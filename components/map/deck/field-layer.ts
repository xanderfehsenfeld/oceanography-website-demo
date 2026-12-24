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
  /**
   * How much of the field to show in each cell, 0 to 1, for a map of only a
   * part of it. All of it without. Pass the same array while it is the same.
   */
  within?: Float32Array | null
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

export const fieldUniforms = {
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

/**
 * The field's colour at a point, as GLSL: declarations to put before
 * `main`. `fieldColor(uv, color)` gives the colour at `uv` (0..1 across the
 * grid's rectangle, v running south) and is false where there is nothing
 * to draw; `shownAt(uv)` is how much of it to show there. Shared by the flat layer below and by the sea floor's mesh
 * (terrain.ts), which draws the same field on its relief.
 */
export const FIELD_GLSL = `\
uniform highp sampler2D valuesTexture;
uniform highp sampler2D nextValuesTexture;
uniform highp sampler2D colLookupTexture;
uniform highp sampler2D rowLookupTexture;
uniform sampler2D lutTexture;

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

bool fieldColor(vec2 uv, out vec4 color) {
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
      return false;
    }
  }

  // field.domain is already log-transformed when logScale is on
  float scaled = field.logScale > 0.5 ? log(1.0 + max(value, 0.0)) : value;
  float t = clamp(
    (scaled - field.domain.x) / (field.domain.y - field.domain.x),
    0.0,
    1.0
  );
  color = texture(lutTexture, vec2((t * 255.0 + 0.5) / 256.0, 0.5));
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

  return true;
}

uniform highp sampler2D withinTexture;

// How much of the field to show here; a texture of one cell is everywhere
float shownAt(vec2 uv) {
  ivec2 last = textureSize(withinTexture, 0) - 1;
  vec2 p = vec2(
    cellCoordinate(colLookupTexture, uv.x),
    cellCoordinate(rowLookupTexture, uv.y)
  ) - 0.5;
  ivec2 base = ivec2(floor(p));
  vec2 f = p - vec2(base);
  float a = texelFetch(withinTexture, clamp(base, ivec2(0), last), 0).r;
  float b = texelFetch(withinTexture, clamp(base + ivec2(1, 0), ivec2(0), last), 0).r;
  float c = texelFetch(withinTexture, clamp(base + ivec2(0, 1), ivec2(0), last), 0).r;
  float d = texelFetch(withinTexture, clamp(base + ivec2(1, 1), ivec2(0), last), 0).r;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
`

const fs = `\
#version 300 es
#define SHADER_NAME field-layer-fragment-shader

precision highp float;

in vec2 vTexCoord;
in vec2 vTexPos;

out vec4 fragColor;

${FIELD_GLSL}
void main(void) {
  // First, as it is cheap and the colour is not
  float shown = shownAt(vTexCoord);
  vec4 color;
  if (shown <= 0.0 || !fieldColor(vTexCoord, color)) {
    discard;
  }
  color.a *= shown;
  fragColor = vec4(color.rgb, color.a * layer.opacity);

  geometry.uv = vTexCoord;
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

type Device = NonNullable<BitmapLayer["context"]>["device"]

/** What of a field's props decides its textures and uniforms */
export type FieldSpec = Pick<
  FieldLayerProps,
  | "grid"
  | "values"
  | "scale"
  | "valuesNext"
  | "blend"
  | "contour"
  | "noValue"
  | "within"
>

const EVERYWHERE = new Float32Array([1])

/**
 * A field on the GPU: its textures, and the uniforms that go with them.
 * Owned by whichever layer draws the field.
 */
export class FieldTextures {
  /** two, so one can hold the step being blended towards */
  private slots?: [Slot, Slot]
  private valuesTexture?: Texture
  private nextValuesTexture?: Texture
  private colLookupTexture?: Texture
  private rowLookupTexture?: Texture
  private lutTexture?: Texture
  private withinTexture?: Texture
  private within?: Float32Array
  private lookupSize = 0
  private scratch?: Float32Array
  private grid?: OceanGrid
  private scale?: ColorScale
  private values?: Float32Array | null
  private valuesNext?: Float32Array | null
  /** false until there is a field to draw */
  hasValues = false

  /** Bring the textures up to date with `spec`; cheap when nothing changed. */
  update(
    device: Device,
    { grid, values, scale, valuesNext, within }: FieldSpec
  ) {
    const gridChanged = grid !== this.grid || !this.slots
    if (gridChanged) {
      this.destroy()
      this.grid = grid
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
      this.colLookupTexture = lookupTexture(lookups.col)
      this.rowLookupTexture = lookupTexture(lookups.row)
      this.lookupSize = lookups.size
      const slot = (): Slot => ({
        texture: device.createTexture({
          format: "r32float",
          width: grid.cols,
          height: grid.rows,
          sampler: NEAREST,
        }),
        source: null,
      })
      this.slots = [slot(), slot()]
      this.lutTexture = device.createTexture({
        format: "rgba8unorm",
        width: 256,
        height: 1,
        sampler: LINEAR,
      })
      this.scratch = new Float32Array(grid.rows * grid.cols)
    }

    if (
      gridChanged ||
      values !== this.values ||
      (valuesNext ?? null) !== (this.valuesNext ?? null)
    ) {
      this.values = values
      this.valuesNext = valuesNext
      const cells = grid.rows * grid.cols
      const slots = this.slots!
      const upload = (slot: Slot, field: Float32Array) => {
        if (slot.source !== field) {
          slot.texture.writeData(toGpuValues(field, this.scratch))
          slot.source = field
        }
        return slot.texture
      }
      this.hasValues = !!values && values.length === cells
      if (this.hasValues && values) {
        // During playback the step that was "next" becomes the current one:
        // it is already in a slot, so only the new "next" is uploaded.
        const held = slots.findIndex((s) => s.source === values)
        const current =
          held >= 0 ? held : slots[0].source === valuesNext ? 1 : 0
        this.valuesTexture = upload(slots[current], values)
        this.nextValuesTexture =
          valuesNext && valuesNext.length === cells
            ? upload(slots[1 - current], valuesNext)
            : undefined
      }
    }

    const shown = within ?? EVERYWHERE
    if (gridChanged || shown !== this.within) {
      this.withinTexture?.destroy()
      this.withinTexture = device.createTexture({
        format: "r32float",
        width: within ? grid.cols : 1,
        height: within ? grid.rows : 1,
        sampler: NEAREST,
      })
      this.withinTexture.writeData(shown)
      this.within = shown
    }

    if (gridChanged || scale !== this.scale) {
      this.scale = scale
      // The scale's colours are RGBA bytes packed into little-endian words
      this.lutTexture!.writeData(
        new Uint8Array(scale.lut.buffer, scale.lut.byteOffset, 256 * 4)
      )
    }
  }

  /** The `field` shader inputs for `spec` (call `update` with it first) */
  uniforms(
    { grid, scale, blend, contour, noValue }: FieldSpec,
    pixelRatio: number
  ) {
    const blending = !!this.nextValuesTexture && !!blend && blend > 0
    const isLog = scale.transform === "log1p"
    const transform = isLog ? Math.log1p : (v: number) => v
    return {
      valuesTexture: this.valuesTexture,
      // A sampler must be bound to something even when it isn't read
      nextValuesTexture: blending ? this.nextValuesTexture : this.valuesTexture,
      colLookupTexture: this.colLookupTexture,
      rowLookupTexture: this.rowLookupTexture,
      lutTexture: this.lutTexture,
      withinTexture: this.withinTexture,
      domain: [transform(scale.domain[0]), transform(scale.domain[1])],
      gridSize: [grid.cols, grid.rows],
      lookupSize: this.lookupSize,
      logScale: isLog ? 1 : 0,
      blend: blending ? Math.min(1, blend!) : 0,
      contourOn: contour ? 1 : 0,
      threshold: contour?.threshold ?? 0,
      hatch: contour?.hatch ? 1 : 0,
      // Line widths are in CSS pixels; gl_FragCoord counts device pixels
      pixelRatio,
      noValueOn: noValue ? 1 : 0,
      noValueColor: (noValue?.color ?? [128, 128, 128]).map((c) => c / 255),
    }
  }

  destroy() {
    for (const slot of this.slots ?? []) slot.texture.destroy()
    this.slots = undefined
    this.valuesTexture = undefined
    this.nextValuesTexture = undefined
    this.colLookupTexture?.destroy()
    this.rowLookupTexture?.destroy()
    this.lutTexture?.destroy()
    this.withinTexture?.destroy()
    this.withinTexture = this.within = undefined
    this.colLookupTexture = this.rowLookupTexture = this.lutTexture = undefined
    this.hasValues = false
    this.values = this.valuesNext = undefined
    this.grid = undefined
    this.scale = undefined
  }
}

const defaultProps: DefaultProps<FieldLayerProps> = {
  grid: { type: "object", value: null as never },
  values: { type: "object", value: null },
  scale: { type: "object", value: null as never },
  valuesNext: { type: "object", value: null },
  blend: { type: "number", value: 0 },
  contour: { type: "object", value: null },
  noValue: { type: "object", value: null },
  within: { type: "object", value: null },
}

interface FieldState {
  textures?: FieldTextures
  model?: {
    shaderInputs: { setProps: (props: Record<string, unknown>) => void }
    draw: (renderPass: unknown) => void
  }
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
    const state = this.state as unknown as FieldState
    state.textures ??= new FieldTextures()
    state.textures.update(
      this.context.device,
      params.props as unknown as FieldLayerProps
    )
  }

  draw() {
    const { model, textures } = this.state as unknown as FieldState
    if (!model || !textures?.hasValues) return
    model.shaderInputs.setProps({
      // The vertex shader is BitmapLayer's and reads this
      bitmap: {
        bounds: [0, 0, 0, 0],
        coordinateConversion: 0,
        desaturate: 0,
        tintColor: [1, 1, 1],
        transparentColor: [0, 0, 0, 0],
      },
      field: textures.uniforms(
        this.props as unknown as FieldLayerProps,
        this.context.device.canvasContext?.cssToDeviceRatio() ?? 1
      ),
    })
    model.draw(this.context.renderPass)
  }

  finalizeState(context: Parameters<BitmapLayer["finalizeState"]>[0]) {
    const { textures } = this.state as unknown as FieldState
    textures?.destroy()
    super.finalizeState(context)
  }
}

type Corner = [number, number, number]
const cornersOf = new WeakMap<OceanGrid, { z: number; corners: Corner[] }>()

/**
 * Layer for a gridded field, drawn flat: at sea level, or `z` metres above
 * it (below, when negative).
 */
export function fieldLayer({
  grid,
  z = 0,
  ...props
}: FieldLayerProps & { id: string; z?: number }) {
  // The same array each time: BitmapLayer rebuilds its mesh when it changes
  let placed = cornersOf.get(grid)
  if (placed?.z !== z) {
    const { west, south, east, north } = grid.bounds
    placed = {
      z,
      corners: [
        [west, south, z],
        [west, north, z],
        [east, north, z],
        [east, south, z],
      ],
    }
    cornersOf.set(grid, placed)
  }
  return new FieldBitmapLayer({
    ...props,
    grid,
    bounds: placed.corners,
    pickable: false,
  } as never)
}
