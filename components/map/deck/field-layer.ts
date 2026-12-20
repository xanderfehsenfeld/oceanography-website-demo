import type { DefaultProps, UpdateParameters } from "@deck.gl/core"
import { BitmapLayer, type BitmapLayerProps } from "@deck.gl/layers"

import type { ColorScale } from "@/lib/ocean/colormap"
import {
  buildIndexLookups,
  LAND_FILL_CELLS,
  toGpuValues,
} from "@/lib/ocean/field-texture"
import type { OceanGrid } from "@/lib/ocean/grid"

/**
 * A gridded ocean field (one value per model grid cell) coloured on the GPU.
 *
 * The values go to the GPU as they are, one float per cell, and the fragment
 * shader does the rest:
 *   - finds the cell under each pixel (the grid's spacing varies, so via the
 *     lookup tables from buildIndexLookups),
 *   - blends the four surrounding cells, skipping land,
 *   - carries the nearest water value a couple of cells inland, and
 *   - applies the colour scale from a 256-colour texture.
 *
 * So changing the colour range or the theme re-uploads nothing but a few
 * numbers, and a new time step is a single 2.5 MB texture upload.
 *
 * Two optional extras, both done in the same shader from the same values so
 * they can never disagree with the colours:
 *   - `valuesNext` + `blend` fade between two time steps, for playback that
 *     doesn't jump from one step to the next;
 *   - `contour` outlines (and hatches) everything below a threshold;
 *   - `noValue` marks water cells that have nothing to show (no bloom start,
 *     say) in a flat hatched colour, and keeps them out of every blend, so
 *     they are never mistaken for a value.
 *
 * The coastline is not drawn by this layer. The field overshoots the model's
 * own blocky coast, and the map masks it with the basemap's water polygons
 * (see field-map.tsx), so it never paints over land.
 */

type Texture = ReturnType<
  NonNullable<BitmapLayer["context"]>["device"]["createTexture"]
>

export type FieldLayerProps = Omit<
  BitmapLayerProps,
  "image" | "bounds" | "data"
> & {
  grid: OceanGrid
  /** rows x cols, row-major, south to north; NaN where there is no data */
  values: Float32Array | null
  scale: ColorScale
  /**
   * The following time step, to blend towards. Pass the same array objects
   * from step to step (don't refill one in place): a field already on the
   * GPU is recognised and not uploaded again.
   */
  valuesNext?: Float32Array | null
  /** 0 = `values`, 1 = `valuesNext` */
  blend?: number
  /** Outline the area below this value, in the field's units */
  contour?: FieldContour | null
  /** Draw cells holding a marker value flat, instead of as a colour of the scale */
  noValue?: FieldNoValue | null
}

/** The marker `FieldNoValue` cells hold: far above any real value. */
export const NO_VALUE = 1e30

export interface FieldNoValue {
  /** cells with NO_VALUE are drawn in this colour (0..255 each), hatched */
  color: [number, number, number]
}

export interface FieldContour {
  threshold: number
  /** also draw diagonal lines across the area below the threshold */
  hatch?: boolean
}

const uniformBlock = `\
layout(std140) uniform fieldUniforms {
  vec2 domain;
  vec2 gridSize;
  float lookupSize;
  float logScale;
  float blend;
  float contourOn;
  float threshold;
  float hatch;
  float pixelRatio;
  float noValueOn;
  vec3 noValueColor;
} field;
`

const fieldUniforms = {
  name: "field",
  vs: uniformBlock,
  fs: uniformBlock,
  uniformTypes: {
    domain: "vec2<f32>",
    gridSize: "vec2<f32>",
    lookupSize: "f32",
    logScale: "f32",
    blend: "f32",
    contourOn: "f32",
    threshold: "f32",
    hatch: "f32",
    pixelRatio: "f32",
    noValueOn: "f32",
    noValueColor: "vec3<f32>",
  },
} as const

const fs = `\
#version 300 es
#define SHADER_NAME field-layer-fragment-shader

precision highp float;

uniform highp sampler2D valuesTexture;
uniform highp sampler2D nextValuesTexture;
uniform highp sampler2D colLookupTexture;
uniform highp sampler2D rowLookupTexture;
uniform sampler2D lutTexture;

in vec2 vTexCoord;
in vec2 vTexPos;

out vec4 fragColor;

const int FILL = ${LAND_FILL_CELLS};

bool isData(float v) {
  return v > -1.0e29;
}

// Water with nothing to show (see FieldNoValue)
bool isNoValue(float v) {
  return field.noValueOn > 0.5 && v > 1.0e29;
}

// Continuous cell coordinate at a position 0..1 across the field
float cellCoordinate(highp sampler2D lookup, float t) {
  float x = clamp(t, 0.0, 1.0) * (field.lookupSize - 1.0);
  int i = int(floor(x));
  int j = min(i + 1, int(field.lookupSize) - 1);
  float a = texelFetch(lookup, ivec2(i, 0), 0).r;
  float b = texelFetch(lookup, ivec2(j, 0), 0).r;
  return mix(a, b, x - float(i));
}

float cellValue(ivec2 cell) {
  ivec2 last = ivec2(field.gridSize) - 1;
  ivec2 at = clamp(cell, ivec2(0), last);
  float v = texelFetch(valuesTexture, at, 0).r;
  if (field.blend > 0.0) {
    // Part-way to the next time step. Land is the same in both.
    float next = texelFetch(nextValuesTexture, at, 0).r;
    if (isNoValue(v) || isNoValue(next)) {
      // A marker can't be faded into a value: switch half-way instead
      v = field.blend < 0.5 ? v : next;
    } else if (isData(v) && isData(next)) {
      v = mix(v, next, field.blend);
    }
  }
  return v;
}

void main(void) {
  vec2 uv = vTexCoord;
  // Cell centres sit at integer + 0.5, so shift to blend between centres
  vec2 p = vec2(
    cellCoordinate(colLookupTexture, uv.x),
    cellCoordinate(rowLookupTexture, uv.y)
  ) - 0.5;
  ivec2 base = ivec2(floor(p));
  vec2 f = p - vec2(base);

  // Bilinear blend of the four surrounding cells, ignoring land
  float sum = 0.0;
  float weight = 0.0;
  float noValueWeight = 0.0;
  for (int dy = 0; dy <= 1; dy++) {
    for (int dx = 0; dx <= 1; dx++) {
      float v = cellValue(base + ivec2(dx, dy));
      float w = (dx == 0 ? 1.0 - f.x : f.x) * (dy == 0 ? 1.0 - f.y : f.y);
      if (isNoValue(v)) {
        noValueWeight += w;
      } else if (isData(v)) {
        sum += v * w;
        weight += w;
      }
    }
  }

  float value;
  if (noValueWeight > weight) {
    // Mostly inside marked cells: theirs is the pixel
    value = 1.0e30;
  } else if (weight > 0.001) {
    value = sum / weight;
  } else {
    // On land: take the nearest water cell, if one is close. (A round
    // reach: a square one would leave square corners where water has no
    // model data, such as rivers.)
    float nearest = (float(FILL) + 0.5) * (float(FILL) + 0.5);
    value = -1.0e30;
    for (int dy = -FILL; dy <= FILL + 1; dy++) {
      for (int dx = -FILL; dx <= FILL + 1; dx++) {
        float v = cellValue(base + ivec2(dx, dy));
        vec2 d = vec2(float(dx), float(dy)) - f;
        float distance2 = dot(d, d);
        if (isData(v) && distance2 < nearest) {
          nearest = distance2;
          value = v;
        }
      }
    }
    if (!isData(value)) {
      discard;
    }
  }

  // field.domain is already log-transformed when logScale is on
  float scaled = field.logScale > 0.5 ? log(1.0 + max(value, 0.0)) : value;
  float t = clamp(
    (scaled - field.domain.x) / (field.domain.y - field.domain.x),
    0.0,
    1.0
  );
  vec4 color = texture(lutTexture, vec2((t * 255.0 + 0.5) / 256.0, 0.5));
  if (isNoValue(value)) {
    // Flat, with thin lines the other way from the contour's hatching, so
    // "nothing to show" doesn't rest on colour alone
    float stripe = mod(gl_FragCoord.x - gl_FragCoord.y, 7.0 * field.pixelRatio);
    color.rgb = mix(
      field.noValueColor,
      vec3(1.0),
      0.45 * step(stripe, 1.2 * field.pixelRatio)
    );
  }

  if (field.contourOn > 0.5) {
    // Distance to the threshold in screen pixels, from how fast the value
    // changes from one pixel to the next. Negative inside (below).
    float d = (value - field.threshold) / max(fwidth(value), 1.0e-6);
    float px = field.pixelRatio;
    if (field.hatch > 0.5 && d < 0.0) {
      // Thin diagonal lines, fixed on the screen, so "below the threshold"
      // doesn't rest on colour alone
      float stripe = mod(gl_FragCoord.x + gl_FragCoord.y, 9.0 * px);
      color.rgb = mix(color.rgb, vec3(1.0), 0.5 * step(stripe, 1.2 * px));
    }
    // A white line with a dark edge reads against every colour of the scale
    float edge = abs(d);
    color.rgb = mix(color.rgb, vec3(0.06), 1.0 - smoothstep(1.6 * px, 2.4 * px, edge));
    color.rgb = mix(color.rgb, vec3(1.0), 1.0 - smoothstep(0.6 * px, 1.2 * px, edge));
  }

  fragColor = vec4(color.rgb, color.a * layer.opacity);

  geometry.uv = uv;
  DECKGL_FILTER_COLOR(fragColor, geometry);
}
`

const NEAREST = {
  minFilter: "nearest",
  magFilter: "nearest",
  addressModeU: "clamp-to-edge",
  addressModeV: "clamp-to-edge",
} as const

const LINEAR = { ...NEAREST, minFilter: "linear", magFilter: "linear" } as const

/** A values texture and the field it currently holds */
interface Slot {
  texture: Texture
  source: Float32Array | null
}

interface FieldState {
  /** two, so one can hold the step being blended towards */
  slots?: [Slot, Slot]
  valuesTexture?: Texture
  nextValuesTexture?: Texture
  colLookupTexture?: Texture
  rowLookupTexture?: Texture
  lutTexture?: Texture
  lookupSize?: number
  scratch?: Float32Array
  hasValues?: boolean
}

const defaultProps: DefaultProps<FieldLayerProps> = {
  grid: { type: "object", value: null as never },
  values: { type: "object", value: null },
  scale: { type: "object", value: null as never },
  valuesNext: { type: "object", value: null },
  blend: { type: "number", value: 0 },
  contour: { type: "object", value: null },
  noValue: { type: "object", value: null },
}

class FieldBitmapLayer extends BitmapLayer<FieldLayerProps> {
  static layerName = "FieldLayer"
  static defaultProps = defaultProps

  getShaders() {
    const shaders = super.getShaders()
    return { ...shaders, fs, modules: [...shaders.modules, fieldUniforms] }
  }

  updateState(params: UpdateParameters<this>) {
    super.updateState(params)
    const { props, oldProps } = params
    const state = this.state as unknown as FieldState
    const { device } = this.context
    const { grid, values, scale, valuesNext } =
      props as unknown as FieldLayerProps
    const old = oldProps as unknown as Partial<FieldLayerProps>

    const gridChanged = grid !== old.grid || !state.slots
    if (gridChanged) {
      this.destroyTextures()
      const lookups = buildIndexLookups(grid)
      const lookupTexture = (data: Float32Array) => {
        const texture = device.createTexture({
          format: "r32float",
          width: lookups.size,
          height: 1,
          sampler: NEAREST,
        })
        texture.writeData(data)
        return texture
      }
      state.colLookupTexture = lookupTexture(lookups.col)
      state.rowLookupTexture = lookupTexture(lookups.row)
      state.lookupSize = lookups.size
      const slot = (): Slot => ({
        texture: device.createTexture({
          format: "r32float",
          width: grid.cols,
          height: grid.rows,
          sampler: NEAREST,
        }),
        source: null,
      })
      state.slots = [slot(), slot()]
      state.lutTexture = device.createTexture({
        format: "rgba8unorm",
        width: 256,
        height: 1,
        sampler: LINEAR,
      })
      state.scratch = new Float32Array(grid.rows * grid.cols)
    }

    if (
      gridChanged ||
      values !== old.values ||
      (valuesNext ?? null) !== (old.valuesNext ?? null)
    ) {
      const cells = grid.rows * grid.cols
      const slots = state.slots!
      const upload = (slot: Slot, field: Float32Array) => {
        if (slot.source !== field) {
          slot.texture.writeData(toGpuValues(field, state.scratch))
          slot.source = field
        }
        return slot.texture
      }
      state.hasValues = !!values && values.length === cells
      if (state.hasValues && values) {
        // During playback the step that was "next" becomes the current one:
        // it is already in a slot, so only the new "next" is uploaded.
        const held = slots.findIndex((s) => s.source === values)
        const current =
          held >= 0 ? held : slots[0].source === valuesNext ? 1 : 0
        state.valuesTexture = upload(slots[current], values)
        state.nextValuesTexture =
          valuesNext && valuesNext.length === cells
            ? upload(slots[1 - current], valuesNext)
            : undefined
      }
    }

    if (gridChanged || scale !== old.scale) {
      // The scale's colours are RGBA bytes packed into little-endian words
      state.lutTexture!.writeData(
        new Uint8Array(scale.lut.buffer, scale.lut.byteOffset, 256 * 4)
      )
    }
  }

  draw() {
    const state = this.state as unknown as FieldState & {
      model?: {
        shaderInputs: { setProps: (props: Record<string, unknown>) => void }
        draw: (renderPass: unknown) => void
      }
    }
    const { grid, scale, blend, contour, noValue } = this
      .props as unknown as FieldLayerProps
    if (!state.model || !state.hasValues) return
    const blending = !!state.nextValuesTexture && !!blend && blend > 0

    const isLog = scale.transform === "log1p"
    const transform = isLog ? Math.log1p : (v: number) => v
    state.model.shaderInputs.setProps({
      // The vertex shader is BitmapLayer's and reads this
      bitmap: {
        bounds: [0, 0, 0, 0],
        coordinateConversion: 0,
        desaturate: 0,
        tintColor: [1, 1, 1],
        transparentColor: [0, 0, 0, 0],
      },
      field: {
        valuesTexture: state.valuesTexture,
        // A sampler must be bound to something even when it isn't read
        nextValuesTexture: blending
          ? state.nextValuesTexture
          : state.valuesTexture,
        colLookupTexture: state.colLookupTexture,
        rowLookupTexture: state.rowLookupTexture,
        lutTexture: state.lutTexture,
        domain: [transform(scale.domain[0]), transform(scale.domain[1])],
        gridSize: [grid.cols, grid.rows],
        lookupSize: state.lookupSize,
        logScale: isLog ? 1 : 0,
        blend: blending ? Math.min(1, blend) : 0,
        contourOn: contour ? 1 : 0,
        threshold: contour?.threshold ?? 0,
        hatch: contour?.hatch ? 1 : 0,
        // Line widths are in CSS pixels; gl_FragCoord counts device pixels
        pixelRatio: this.context.device.canvasContext?.cssToDeviceRatio() ?? 1,
        noValueOn: noValue ? 1 : 0,
        noValueColor: (noValue?.color ?? [128, 128, 128]).map((c) => c / 255),
      },
    })
    state.model.draw(this.context.renderPass)
  }

  finalizeState(context: Parameters<BitmapLayer["finalizeState"]>[0]) {
    this.destroyTextures()
    super.finalizeState(context)
  }

  private destroyTextures() {
    const state = this.state as unknown as FieldState
    for (const slot of state.slots ?? []) slot.texture.destroy()
    state.slots = undefined
    state.valuesTexture = undefined
    state.nextValuesTexture = undefined
    for (const key of [
      "colLookupTexture",
      "rowLookupTexture",
      "lutTexture",
    ] as const) {
      state[key]?.destroy()
      state[key] = undefined
    }
  }
}

const boundsOf = new WeakMap<OceanGrid, [number, number, number, number]>()

/** Layer for a gridded field, drawn flat at sea level. */
export function fieldLayer({
  grid,
  ...props
}: FieldLayerProps & { id: string }) {
  // The same array each time: BitmapLayer rebuilds its mesh when it changes
  let bounds = boundsOf.get(grid)
  if (!bounds) {
    const { west, south, east, north } = grid.bounds
    bounds = [west, south, east, north]
    boundsOf.set(grid, bounds)
  }
  return new FieldBitmapLayer({
    ...props,
    grid,
    bounds,
    pickable: false,
  } as never)
}
