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
 * The coastline is not drawn by this layer. The field is flat at sea level
 * and overshoots the model's own blocky coast; the terrain, which rises
 * above sea level on land, hides the overshoot through the depth buffer, the
 * same way it hides drifters on land (see terrain.ts).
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
}

const uniformBlock = `\
layout(std140) uniform fieldUniforms {
  vec2 domain;
  vec2 gridSize;
  float lookupSize;
  float logScale;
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
  },
} as const

const fs = `\
#version 300 es
#define SHADER_NAME field-layer-fragment-shader

precision highp float;

uniform highp sampler2D valuesTexture;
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
  return texelFetch(valuesTexture, clamp(cell, ivec2(0), last), 0).r;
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
  for (int dy = 0; dy <= 1; dy++) {
    for (int dx = 0; dx <= 1; dx++) {
      float v = cellValue(base + ivec2(dx, dy));
      float w = (dx == 0 ? 1.0 - f.x : f.x) * (dy == 0 ? 1.0 - f.y : f.y);
      if (isData(v)) {
        sum += v * w;
        weight += w;
      }
    }
  }

  float value;
  if (weight > 0.001) {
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

interface FieldState {
  valuesTexture?: Texture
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
    const { grid, values, scale } = props as unknown as FieldLayerProps
    const old = oldProps as unknown as Partial<FieldLayerProps>

    const gridChanged = grid !== old.grid || !state.valuesTexture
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
      state.valuesTexture = device.createTexture({
        format: "r32float",
        width: grid.cols,
        height: grid.rows,
        sampler: NEAREST,
      })
      state.lutTexture = device.createTexture({
        format: "rgba8unorm",
        width: 256,
        height: 1,
        sampler: LINEAR,
      })
      state.scratch = new Float32Array(grid.rows * grid.cols)
    }

    if (gridChanged || values !== old.values) {
      state.hasValues = !!values && values.length === grid.rows * grid.cols
      if (state.hasValues && values) {
        state.valuesTexture!.writeData(toGpuValues(values, state.scratch))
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
    const { grid, scale } = this.props as unknown as FieldLayerProps
    if (!state.model || !state.hasValues) return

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
        colLookupTexture: state.colLookupTexture,
        rowLookupTexture: state.rowLookupTexture,
        lutTexture: state.lutTexture,
        domain: [transform(scale.domain[0]), transform(scale.domain[1])],
        gridSize: [grid.cols, grid.rows],
        lookupSize: state.lookupSize,
        logScale: isLog ? 1 : 0,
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
    for (const key of [
      "valuesTexture",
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
