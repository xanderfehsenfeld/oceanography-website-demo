import {
  CompositeLayer,
  Layer,
  project32,
  type DefaultProps,
  type UpdateParameters,
  type Viewport,
} from "@deck.gl/core"
import { TileLayer } from "@deck.gl/geo-layers"
import { Model } from "@luma.gl/engine"

import { LAND_FILL_CELLS } from "@/lib/ocean/field-texture"
import { cellIndex, nearestDataCell, type OceanGrid } from "@/lib/ocean/grid"
import {
  exaggerationAt,
  heightAt,
  heightSurface,
  rimOf,
  shownOnSurface,
  wallMesh,
  type HeightSurface,
  type Ring,
  type SurfaceMesh,
  type WallMesh,
} from "@/lib/ocean/height-surface"

import { BASEMAP_TILES } from "./basemap"
import {
  clip,
  holdsData,
  loadWater,
  waterMaskLayer,
  type WaterFeature,
} from "./water-mask"

/**
 * A gridded field drawn as a lit surface whose height is the value: the sea
 * level, as in the movies of "Spatial patterns of the tide". One colour all
 * over; height and shade say it all.
 *
 * deck.gl's own 3D bars (ColumnLayer) would need one per cell, hundreds of
 * thousands. This is one mesh that never changes (lib/ocean/
 * height-surface.ts): the vertex shader lifts it by the heights in a
 * texture, so a time step is one small upload and the frames between two
 * steps are none at all.
 *
 * The surface is cut at the coast by a mask of the basemap's water, like all
 * data, but one without the lakes, which the model does not have. Walls along
 * the outlines of that same water stand from the ground up to that edge, so the water is a solid
 * body and not a sheet in the air.
 */

/**
 * Slopes are lit as they are at this zoom at the closest. Further in the
 * surface is drawn less steep, and would lose all shade.
 */
const SHADE_ZOOM = 7.5
/** And as if they were this much steeper than they are drawn */
const SHADE_BOOST = 3

type Texture = ReturnType<
  NonNullable<Layer["context"]>["device"]["createTexture"]
>
type Device = NonNullable<Layer["context"]>["device"]
type RGB = [number, number, number]

interface HeightLayerProps {
  grid: OceanGrid
  /** As for FieldLayer (field-layer.ts) */
  values: Float32Array | null
  valuesNext?: Float32Array | null
  blend?: number
  /** The value drawn at the map's own level; the rest stands above it */
  base: number
  color: RGB
  /** As for FieldLayer: where less than all of it is shown it is see-through */
  within?: Float32Array | null
}

// ─── the heights on the GPU ──────────────────────────────────────────────────

const uniformBlock = `\
layout(std140) uniform heightUniforms {
  float base;
  float exaggeration;
  float shadeExaggeration;
  float blend;
  vec3 color;
} height;
`

const heightUniforms = {
  name: "height",
  vs: `${uniformBlock}
uniform highp sampler2D heightsTexture;
uniform highp sampler2D nextHeightsTexture;
uniform highp sampler2D shownTexture;

// How much of the surface to show at a cell; a texture of one is everywhere
float height_shownAt(ivec2 cell) {
  ivec2 last = textureSize(shownTexture, 0) - 1;
  return texelFetch(shownTexture, clamp(cell, ivec2(0), last), 0).r;
}

bool height_isWater(float h) {
  return h > -1.0e29;
}

float height_ofCell(ivec2 cell, float missing) {
  ivec2 at = clamp(cell, ivec2(0), textureSize(heightsTexture, 0) - 1);
  float a = texelFetch(heightsTexture, at, 0).r;
  float b = texelFetch(nextHeightsTexture, at, 0).r;
  return height_isWater(a) && height_isWater(b) ? mix(a, b, height.blend) : missing;
}

// Metres above the map, as drawn
float height_lift(float h) {
  return max(h - height.base, 0.0) * height.exaggeration;
}
`,
  fs: uniformBlock,
  uniformTypes: {
    base: "f32",
    exaggeration: "f32",
    shadeExaggeration: "f32",
    blend: "f32",
    color: "vec3<f32>",
  },
} as const

interface Slot {
  texture: Texture
  source: Float32Array | null
}

const EVERYWHERE = new Float32Array([1])

/** The two time steps on the map, shared by the surface and its walls */
class HeightTextures {
  /** two, so that one can hold the step being blended towards */
  private slots?: [Slot, Slot]
  private current = 0
  private shownTexture?: Texture
  private shown?: Float32Array
  private props?: HeightLayerProps
  mesh?: SurfaceMesh

  update(device: Device, props: HeightLayerProps, surface: HeightSurface) {
    this.props = props
    const { mesh } = surface
    if (mesh !== this.mesh) {
      this.destroy()
      const slot = (): Slot => ({
        texture: device.createTexture({
          format: "r32float",
          width: mesh.cols,
          height: mesh.rows,
          sampler: { minFilter: "nearest", magFilter: "nearest" },
        }),
        source: null,
      })
      this.slots = [slot(), slot()]
      this.mesh = mesh
    }
    const next = props.valuesNext
      ? heightSurface(props.grid, props.valuesNext)
      : surface
    // While playing, the step that was next becomes the current one and is
    // on the GPU already
    const slots = this.slots!
    const held = slots.findIndex((s) => s.source === surface.heights)
    this.current = held >= 0 ? held : slots[0].source === next.heights ? 1 : 0
    const upload = (slot: Slot, { heights }: HeightSurface) => {
      if (slot.source === heights) return
      slot.texture.writeData(heights)
      slot.source = heights
    }
    upload(slots[this.current], surface)
    if (next !== surface) upload(slots[1 - this.current], next)

    const { grid, values, within } = props
    const shown =
      values && within ? shownOnSurface(grid, values, within) : EVERYWHERE
    if (shown !== this.shown) {
      this.shownTexture?.destroy()
      this.shownTexture = device.createTexture({
        format: "r32float",
        width: shown === EVERYWHERE ? 1 : mesh.cols,
        height: shown === EVERYWHERE ? 1 : mesh.rows,
        sampler: { minFilter: "nearest", magFilter: "nearest" },
      })
      this.shownTexture.writeData(shown)
      this.shown = shown
    }
  }

  uniforms(zoom: number) {
    const { slots, current, props } = this
    if (!slots || !props) return null
    const now = slots[current].texture
    return {
      base: props.base,
      exaggeration: exaggerationAt(zoom),
      shadeExaggeration:
        SHADE_BOOST * exaggerationAt(Math.min(zoom, SHADE_ZOOM)),
      blend: props.valuesNext ? props.blend : 0,
      color: props.color.map((c) => c / 255),
      heightsTexture: now,
      nextHeightsTexture: props.valuesNext ? slots[1 - current].texture : now,
      shownTexture: this.shownTexture,
    }
  }

  destroy() {
    for (const slot of this.slots ?? []) slot.texture.destroy()
    this.shownTexture?.destroy()
    this.shownTexture = this.shown = undefined
    this.slots = undefined
    this.mesh = undefined
  }
}

// ─── the surface and the walls ───────────────────────────────────────────────

interface PartProps<Mesh> {
  mesh: Mesh
  /** Read when drawing, so a new time step makes no new layer */
  heights: HeightTextures
}

const partDefaults = {
  mesh: { type: "object", value: null },
  heights: { type: "object", value: null, compare: false },
} as never

/** A mesh of triangles that stands on the heights */
abstract class HeightPart<Mesh extends { indices: Uint32Array }> extends Layer<
  PartProps<Mesh>
> {
  static layerName = "HeightPart"
  static defaultProps = partDefaults

  declare state: { model?: Model }

  /** The mesh's arrays and how many numbers of each belong to a vertex */
  protected abstract sizes: Record<string, number>
  protected abstract shaders: { vs: string; fs: string }

  getShaders() {
    return super.getShaders({
      ...this.shaders,
      modules: [project32, heightUniforms],
    })
  }

  initializeState() {
    const attributes = this.getAttributeManager()!
    const from = (key: string) => (attribute: { value: unknown }) => {
      attribute.value = (this.props.mesh as Record<string, unknown>)[key]
    }
    attributes.remove(["instancePickingColors"])
    attributes.add({
      indices: {
        size: 1,
        isIndexed: true,
        update: from("indices"),
        noAlloc: true,
      },
      ...Object.fromEntries(
        Object.entries(this.sizes).map(([key, size]) => [
          key,
          { size, update: from(key), noAlloc: true },
        ])
      ),
    } as never)
  }

  updateState({ props, oldProps, changeFlags }: UpdateParameters<this>) {
    const attributes = this.getAttributeManager()!
    if (changeFlags.extensionsChanged) {
      this.state.model?.destroy()
      this.state.model = new Model(this.context.device, {
        ...this.getShaders(),
        id: this.props.id,
        bufferLayout: attributes.getBufferLayouts(),
        topology: "triangle-list",
        isInstanced: false,
      })
      attributes.invalidateAll()
    }
    if (props.mesh !== oldProps.mesh) attributes.invalidateAll()
    this.state.model!.setVertexCount(props.mesh.indices.length)
  }

  draw() {
    const { model } = this.state
    const height = this.props.heights.uniforms(this.context.viewport.zoom)
    if (!model || !height) return
    model.shaderInputs.setProps({ height })
    model.draw(this.context.renderPass)
  }
}

/** Low in the west, across the slope of the shelf and the straits */
const SUN_GLSL = "const vec3 SUN = vec3(-0.62, 0.35, 0.70);"

class HeightSurfaceLayer extends HeightPart<SurfaceMesh> {
  static layerName = "HeightSurfaceLayer"
  static defaultProps = partDefaults

  protected sizes = { positions: 3, cells: 2, spans: 2 }
  protected shaders = {
    vs: `\
#version 300 es
#define SHADER_NAME height-surface-vertex-shader

in vec3 positions;
in vec2 cells;
in vec2 spans;
out vec3 vNormal;
out float vShown;

void main(void) {
  ivec2 cell = ivec2(cells + 0.5);
  vShown = height_shownAt(cell);
  float h = height_ofCell(cell, height.base);

  geometry.worldPosition = vec3(positions.xy, height_lift(h));
  gl_Position = project_position_to_clipspace(
    geometry.worldPosition, vec3(0.0), vec3(0.0), geometry.position
  );
  DECKGL_FILTER_GL_POSITION(gl_Position, geometry);

  vec2 rise = vec2(
    height_ofCell(cell + ivec2(1, 0), h) - height_ofCell(cell - ivec2(1, 0), h),
    height_ofCell(cell + ivec2(0, 1), h) - height_ofCell(cell - ivec2(0, 1), h)
  );
  vNormal = vec3(-rise / spans * height.shadeExaggeration, 1.0);
}
`,
    fs: `\
#version 300 es
#define SHADER_NAME height-surface-fragment-shader

precision highp float;

in vec3 vNormal;
in float vShown;
out vec4 fragColor;

${SUN_GLSL}

void main(void) {
  if (vShown <= 0.004) discard;
  // Level water has the colour itself
  float light = max(dot(normalize(vNormal), SUN), 0.0) / SUN.z;
  vec3 color = height.color * mix(0.5, 1.0, min(light, 1.0));
  color = mix(color, vec3(1.0), 1.1 * clamp(light - 1.0, 0.0, 0.6));
  fragColor = vec4(color, vShown * layer.opacity);
  DECKGL_FILTER_COLOR(fragColor, geometry);
}
`,
  }
}

class HeightWallLayer extends HeightPart<WallMesh> {
  static layerName = "HeightWallLayer"
  static defaultProps = partDefaults

  protected sizes = { positions: 3, cells: 2, sides: 2 }
  protected shaders = {
    vs: `\
#version 300 es
#define SHADER_NAME height-wall-vertex-shader

// z is 1 at the top of the wall and 0 at its foot
in vec3 positions;
in vec2 cells;
in vec2 sides;
out float vTop;
out float vLight;
out float vShown;

${SUN_GLSL}

void main(void) {
  // Between the vertices of the surface, as its triangles are
  ivec2 cell = ivec2(floor(cells));
  vec2 f = cells - vec2(cell);
  float sum = 0.0;
  float weight = 0.0;
  float shown = 0.0;
  for (int i = 0; i < 4; i++) {
    ivec2 corner = ivec2(i & 1, i >> 1);
    float h = height_ofCell(cell + corner, -1.0e30);
    float w = (corner.x == 1 ? f.x : 1.0 - f.x) * (corner.y == 1 ? f.y : 1.0 - f.y);
    if (height_isWater(h)) {
      sum += h * w;
      shown += height_shownAt(cell + corner) * w;
      weight += w;
    }
  }
  vShown = weight > 0.01 ? shown / weight : 0.0;
  float lift = weight > 0.01 ? height_lift(sum / weight) : 0.0;

  geometry.worldPosition = vec3(positions.xy, lift * positions.z);
  gl_Position = project_position_to_clipspace(
    geometry.worldPosition, vec3(0.0), vec3(0.0), geometry.position
  );
  DECKGL_FILTER_GL_POSITION(gl_Position, geometry);

  vTop = positions.z;
  // Whichever way its ring runs, the side seen is the one lit
  vec2 side = sides;
  if (dot(side, project.cameraPosition.xy - geometry.position.xy) < 0.0) side = -side;
  vLight = 0.5 + 0.5 * dot(side, normalize(SUN.xy));
}
`,
    fs: `\
#version 300 es
#define SHADER_NAME height-wall-fragment-shader

precision highp float;

in float vTop;
in float vLight;
in float vShown;
out vec4 fragColor;

void main(void) {
  if (vShown <= 0.004) discard;
  // Darker than any of the surface, and more so towards the foot
  float light = mix(0.52, 0.68, vLight) * mix(0.72, 1.0, vTop);
  fragColor = vec4(height.color * light, vShown * layer.opacity);
  DECKGL_FILTER_COLOR(fragColor, geometry);
}
`,
  }
}

// ─── both together ───────────────────────────────────────────────────────────

const ringsOf = ({ geometry }: WaterFeature): Ring[] =>
  geometry?.type === "Polygon"
    ? (geometry.coordinates as Ring[])
    : geometry?.type === "MultiPolygon"
      ? (geometry.coordinates as Ring[][]).flat()
      : []

const defaultProps: DefaultProps<HeightLayerProps> = {
  grid: { type: "object", value: null as never },
  values: { type: "object", value: null },
  valuesNext: { type: "object", value: null },
  blend: { type: "number", value: 0 },
  base: { type: "number", value: 0 },
  color: { type: "color", value: [80, 150, 190] },
  within: { type: "object", value: null },
}

class HeightLayer extends CompositeLayer<Required<HeightLayerProps>> {
  static layerName = "HeightLayer"
  static defaultProps = defaultProps as never

  declare state: {
    heights?: HeightTextures
    surface?: HeightSurface
    /** Made once: a new one would be painted again at every frame */
    mask?: Layer
  }

  updateState({ props }: UpdateParameters<this>) {
    const { grid, values } = props
    if (!values || values.length !== grid.rows * grid.cols) return
    const surface = heightSurface(grid, values)
    this.state.heights ??= new HeightTextures()
    this.state.heights.update(this.context.device, props, surface)
    this.state.surface = surface
    this.state.mask ??= waterMaskLayer(`${props.id}-water`, "model")
    this.setNeedsRedraw()
  }

  finalizeState(context: Parameters<CompositeLayer["finalizeState"]>[0]) {
    this.state.heights?.destroy()
    super.finalizeState(context)
  }

  renderLayers() {
    const { surface, heights } = this.state
    if (!surface || !heights) return null
    const { grid } = this.props
    const { mesh } = surface
    // Not cut by the mask, whose edge they stand on
    const walls = { heights, data: [], pickable: false }
    return [
      this.state.mask,
      new HeightWallLayer({
        ...walls,
        id: `${this.props.id}-rim`,
        mesh: rimOf(grid, surface),
      } as never),
      new TileLayer({
        id: `${this.props.id}-coast`,
        data: BASEMAP_TILES.url,
        minZoom: BASEMAP_TILES.minZoom,
        maxZoom: BASEMAP_TILES.maxZoom,
        extent: BASEMAP_TILES.bounds,
        pickable: false,
        refinementStrategy: "no-overlap",
        getTileData: async ({
          url,
          index,
          bbox,
        }: {
          url?: string | null
          index: { x: number; y: number; z: number }
          bbox: { west: number; south: number; east: number; north: number }
        }) => {
          const water = url ? await loadWater(url, index) : []
          const rings = water.filter(holdsData).flatMap(ringsOf)
          return wallMesh(rings, grid, surface, bbox)
        },
        updateTriggers: { getTileData: mesh },
        renderSubLayers: ({ id, data }: { id: string; data?: WallMesh }) =>
          data?.indices.length
            ? new HeightWallLayer({ ...walls, id, mesh: data } as never)
            : null,
      } as never),
      // After the walls: its soft edge is blended with what is behind it
      new HeightSurfaceLayer(
        this.getSubLayerProps({ id: "surface", data: [], mesh, heights })
      ),
    ]
  }
}

export const heightLayer = (props: HeightLayerProps & { id: string }) =>
  new HeightLayer({
    ...props,
    pickable: false,
    extensions: [clip],
    // deck.gl names a mask after the outermost layer it is made in
    maskId: props.id,
    maskByInstance: false,
  } as never)

// ─── things on the surface ───────────────────────────────────────────────────

/** Where the surface is, for what is placed on it and pointed at on it */
export interface Raised {
  /** Metres above the map as drawn, 0 where there is no water */
  liftAt: (lng: number, lat: number) => number
  /** No water is lifted higher than this */
  top: number
}

export function raisedBy(
  {
    grid,
    values,
    valuesNext,
    blend = 0,
    base,
    within,
  }: Omit<HeightLayerProps, "color">,
  zoom: number
): Raised {
  const exaggeration = exaggerationAt(zoom)
  const now = values && heightSurface(grid, values)
  const next = valuesNext ? heightSurface(grid, valuesNext) : null
  const highest = Math.max(base, now?.highest ?? base, next?.highest ?? base)
  return {
    top: (highest - base) * exaggeration,
    liftAt: (lng, lat) => {
      if (!now) return 0
      // The surface reaches further inland than any value is read for, under
      // the edge it is cut at (LAND_FILL_CELLS): not there for the pointer
      const isRead = nearestDataCell(
        grid,
        lat,
        lng,
        (cell) => !Number.isNaN(values[cellIndex(grid, cell)]),
        LAND_FILL_CELLS
      )
      if (!isRead) return 0
      // Nor where it is hardly to be seen
      if (within && !(within[cellIndex(grid, isRead)] > 0.5)) return 0
      const a = heightAt(grid, now, lng, lat)
      const h = next ? a + (heightAt(grid, next, lng, lat) - a) * blend : a
      return h > base ? (h - base) * exaggeration : 0
    },
  }
}

/** A viewport that puts places at sea on the raised surface */
export const raisedViewport = (
  viewport: Viewport,
  { liftAt }: Pick<Raised, "liftAt">
) =>
  Object.create(viewport, {
    project: {
      value: (
        [lng, lat, z = 0]: number[],
        options?: Parameters<Viewport["project"]>[1]
      ) => viewport.project([lng, lat, z + liftAt(lng, lat)], options),
    },
  }) as Viewport

const MARCH_STEPS = 48

/**
 * The place under a pixel: where the line of sight first meets the raised
 * water, or the ground when it meets none.
 */
export function placeUnder(
  viewport: Pick<Viewport, "unproject">,
  [x, y]: [number, number],
  { liftAt, top }: Raised
): [number, number] {
  const at = (z: number) => viewport.unproject([x, y], { targetZ: z })
  const isUnder = (z: number) => {
    const [lng, lat] = at(z)
    return liftAt(lng, lat) >= z
  }
  let above = top
  for (let i = MARCH_STEPS; top > 0 && i > 0; i--) {
    const z = (top * i) / MARCH_STEPS
    if (isUnder(z)) {
      let under = z
      for (let j = 0; j < 6; j++) {
        const middle = (above + under) / 2
        if (isUnder(middle)) under = middle
        else above = middle
      }
      return at(under).slice(0, 2) as [number, number]
    }
    above = z
  }
  return at(0).slice(0, 2) as [number, number]
}
