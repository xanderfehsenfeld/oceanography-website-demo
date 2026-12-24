import {
  CompositeLayer,
  COORDINATE_SYSTEM,
  type DefaultProps,
  type Layer,
  type LayerProps,
  type UpdateParameters,
} from "@deck.gl/core"
import { TileLayer, _Tileset2D as Tileset2D } from "@deck.gl/geo-layers"
import { SimpleMeshLayer } from "@deck.gl/mesh-layers"

import { TILE_DEBOUNCE_MS } from "./basemap"
import { FLOOR_SHADING_BOOST, WaterTint } from "./bathymetry"
import {
  FIELD_GLSL,
  FieldSpec,
  FieldTextures,
  fieldUniforms,
} from "./field-layer"
import { SmoothMaskExtension } from "./smooth-mask"
import { loadTerrainTile } from "./terrain-client"
import {
  FLOOR_RULES,
  getTerrainMode,
  LAND_RULES,
  RefinementRules,
  selectTiles,
  TerrainMode,
  tileKind,
  TileIndex,
  encodingOf,
  tileTemplate,
} from "./terrain-manifest"
import {
  TERRAIN_EXAGGERATION,
  TileMesh,
  WATER_LEVEL_M,
} from "./terrain-pipeline"

/**
 * Terrain for the deck.gl maps.
 *
 * Elevation comes from our own tile set (built by tiles/terrain in this
 * repository, served from github.com/xanderfehsenfeld/terrain-tiles: USGS
 * 3DEP + NRCan MRDEM, and from version 2 the sea floor from NOAA NCEI), as
 * Terrarium PNGs up to version 2 and hq16 files from version 3 (hq16.ts).
 * The vector basemap (see basemap.ts) is draped over it.
 *
 * This layer draws the land. Each tile is fetched, cleaned and meshed in a
 * worker (terrain-pipeline.ts), with everything below SEA_LEVEL_CLAMP_M
 * flattened to just under z = 0, where the data is drawn, so that:
 *   - drifters float just above the water and low ground, and
 *   - higher land rises above z = 0 and hides data behind it in the 3D view.
 * The sea itself is cut out of the mesh with the basemap's sea polygons
 * (water-mask.ts), per pixel, so the coast is as sharp as the screen at any
 * zoom, whatever the resolution of the elevation tiles; a flat water surface
 * below shows through (see deck-map.tsx).
 *
 * Which tiles are drawn comes from the tile set's manifest when it has one
 * (terrain-manifest.ts).
 */

export { TERRAIN_EXAGGERATION }

/** Where the flattened water and low ground sit, in the mesh's own units */
export const LOW_GROUND_Z = WATER_LEVEL_M * TERRAIN_EXAGGERATION

/** Highest zoom of the first tile set, which has no manifest to say so */
const LEGACY_MAX_ZOOM = 11

/**
 * Hosts the maps may load tiles from: our own GitHub Pages sites. A unit
 * test checks every tile URL in components/map/deck against this list.
 */
export const TILE_HOSTS = ["xanderfehsenfeld.github.io"]
const LOCAL_HOSTS = ["localhost", "127.0.0.1"]

/**
 * Our tile set's own files (version 3, hq16). Its manifest names them too;
 * the address matters when the manifest cannot be loaded (encodingOf).
 */
const DEFAULT_TILES_URL =
  "https://xanderfehsenfeld.github.io/terrain-tiles/{z}/{x}/{y}.bin"

/**
 * NEXT_PUBLIC_TERRAIN_TILES_URL can point the terrain at another copy of
 * our tiles (a local build of the tile set, say). In a production build it
 * is only honoured for our own hosts and this machine, so a stray setting
 * can never send the site's visitors to someone else's tile service.
 */
export function resolveTilesUrl(
  override: string | undefined,
  isProduction: boolean
) {
  if (!override) return DEFAULT_TILES_URL
  let host: string | null = null
  try {
    host = new URL(override.replace(/[{}]/g, "")).hostname
  } catch {
    // not a URL (the old "aws" shortcut, a typo): ignored
  }
  const own = host !== null && [...TILE_HOSTS, ...LOCAL_HOSTS].includes(host)
  if (host === null || (isProduction && !own)) {
    console.warn(
      `NEXT_PUBLIC_TERRAIN_TILES_URL ignored (${override}): not one of our tile hosts`
    )
    return DEFAULT_TILES_URL
  }
  return override
}

export const ELEVATION_SOURCE = {
  url: resolveTilesUrl(
    process.env.NEXT_PUBLIC_TERRAIN_TILES_URL,
    process.env.NODE_ENV === "production"
  ),
  attribution: {
    label: "USGS 3DEP / NRCan MRDEM",
    href: "https://github.com/xanderfehsenfeld/terrain-tiles#sources",
  },
}

// ─── which tiles ─────────────────────────────────────────────────────────────

/**
 * Height error allowed in a shore tile's mesh, in exaggerated metres: 3 m
 * from zoom 12, where a tile pixel is 26 m of ground, doubling with each
 * zoom out to stay about a tenth of a pixel. A fixed 3 m made a regional
 * view's tiles, whose pixels are hundreds of metres across, mesh nearly
 * every pixel. (Shading does not suffer: normals come from the height grid,
 * not from the triangles.)
 */
export const meshErrorForZoom = (z: number) =>
  3 * 2 ** Math.min(5, Math.max(0, 12 - z))

/**
 * The sea floor is drawn compressed and at half the land's relief (see
 * bathymetry.ts), so an error that is invisible on a mountainside would
 * flatten it away.
 */
const FLOOR_ERROR_DIVISOR = 8

type TileIndicesOptions = Parameters<Tileset2D["getTileIndices"]>[0]

/** Tile selection from the manifest; see terrain-manifest.ts for the rules. */
export class ManifestTileset extends Tileset2D {
  protected rules: RefinementRules = LAND_RULES

  getTileIndices(options: TileIndicesOptions) {
    const mode = getTerrainMode()
    // Nothing until we know which tiles exist: the wait is one small request
    if (mode.status === "pending") return []
    if (mode.status === "legacy")
      return super.getTileIndices({ ...options, maxZoom: LEGACY_MAX_ZOOM })
    return selectTiles(
      mode.manifest,
      super.getTileIndices({
        ...options,
        maxZoom: mode.manifest.maxzoom,
      }) as TileIndex[],
      this.rules
    )
  }
}

/** The sea floor's tiles (only ever used with a manifest) */
export class SeaFloorTileset extends ManifestTileset {
  protected rules = FLOOR_RULES
}

// ─── the land mesh ───────────────────────────────────────────────────────────

type RGB = [number, number, number]
type RGBA = [number, number, number, number]

const coastUniformBlock = `\
layout(std140) uniform coastUniforms {
  vec4 color;
  float width;
  float relief;
  float taper;
  float lowZ;
} coast;
`

const coastUniforms = {
  name: "coast",
  // declared for both stages, as luma.gl binds a module's block by its
  // presence in the vertex shader. The vertex shader reads the sea mask
  // too (see "vs:DECKGL_FILTER_SIZE").
  vs: `${coastUniformBlock}uniform sampler2D mask_texture;\n`,
  fs: coastUniformBlock,
  uniformTypes: {
    color: "vec4<f32>",
    width: "f32",
    relief: "f32",
    taper: "f32",
    lowZ: "f32",
  },
} as const

/**
 * The land comes down to the water's level over this many tile pixels
 * before the coastline (65 m at zoom 13, 260 m at zoom 11). The coastline is cut per screen pixel from the
 * basemap's polygons and does not follow the elevation pixels: where a
 * bluff stands at the shore the cut ran across the steep triangles between
 * a high pixel and a sea pixel, and its edge zigzagged up and down like a
 * row of spikes. With the ground lowered towards the line, the cut always
 * falls on level ground.
 */
const SHORE_TAPER_PX = 5

interface LandMeshProps {
  /** Colour of the line along the water's edge; alpha 0 for none */
  coastColor?: RGBA
  /** Its width, in screen pixels */
  coastWidth?: number
  /** The z scale the mesh is drawn at (see `reliefForZoom`) */
  relief?: number
  /** SHORE_TAPER_PX of this tile, in the mesh's units; 0 for none */
  shoreTaper?: number
}

/**
 * One terrain tile's mesh. The MaskExtension it is given cuts the sea out
 * of it; this adds the coastline: land pixels with sea within `coastWidth`
 * screen pixels are tinted. Drawn here, not as a line layer, because the
 * mask is the one edge everything agrees on: the land, the water and the
 * data clipped to it all meet exactly on this line.
 */
class LandMeshLayer extends SimpleMeshLayer<unknown, LandMeshProps> {
  static layerName = "LandMeshLayer"
  static defaultProps = {
    coastColor: { type: "color", value: [0, 0, 0, 0] },
    coastWidth: { type: "number", value: 1.5 },
    relief: { type: "number", value: 1 },
    shoreTaper: { type: "number", value: 0 },
  } as never

  getShaders() {
    const shaders = super.getShaders()
    return {
      ...shaders,
      modules: [...shaders.modules, coastUniforms],
      inject: {
        ...shaders.inject,
        // The mesh is drawn flatter than it was built (getScale), so its
        // slopes, and with them the shading, are scaled to match. (deck.gl
        // would turn the normals the wrong way for a non-uniform scale.)
        "vs:#main-end": `\
normals_commonspace = project_normal(vec3(normals.xy * coast.relief, normals.z));
`,
        // Vertices near the sea (by the mask, sampled on two rings around
        // the vertex) are lowered towards the water's level; see
        // SHORE_TAPER_PX. `size` is the vertex's position in the mesh's own
        // (Web Mercator) units.
        "vs:DECKGL_FILTER_SIZE": `\
if (mask.enabled && coast.taper > 0.0) {
  vec2 at = mask_getCoords(project_position(vec4(size.xy, 0.0, 1.0)));
  // never less than a few texels of the mask, or the ring would miss the sea
  vec2 reach = max(coast.taper / (mask.bounds.zw - mask.bounds.xy), vec2(3.0) / vec2(textureSize(mask_texture, 0)));
  float land = 0.0;
  for (int i = 0; i < 16; i++) {
    float angle = float(i) * 0.7853982;
    vec2 offset = vec2(cos(angle), sin(angle)) * reach * (i < 8 ? 1.0 : 0.5);
    vec4 m = textureLod(mask_texture, at + offset, 0.0);
    land += mask.channel == 0 ? m.r : mask.channel == 1 ? m.g : mask.channel == 2 ? m.b : m.a;
  }
  size.z = mix(coast.lowZ, size.z, smoothstep(0.5, 1.0, land / 16.0));
}
`,
        "fs:#main-end": `\
if (mask.enabled && coast.color.a > 0.0 && !bool(picking.isActive)) {
  vec2 dx = dFdx(mask_texCoords) * coast.width;
  vec2 dy = dFdy(mask_texCoords) * coast.width;
  vec2 da = (dx + dy) * 0.7071;
  vec2 db = (dx - dy) * 0.7071;
  // eight directions: four left gaps in the line wherever the coast ran
  // diagonally to them
  // Smoothing costs 72 lookups, so first look for water near by: single
  // ones, round two rings, the outer past the reach of the smoothing
  float near = 1.0;
  for (int i = 1; i <= 2; i++) {
    float ring = float(i);
    near = min(near, min(
      min(
        min(mask_channelValue(mask_texCoords + dx * ring), mask_channelValue(mask_texCoords - dx * ring)),
        min(mask_channelValue(mask_texCoords + dy * ring), mask_channelValue(mask_texCoords - dy * ring))
      ),
      min(
        min(mask_channelValue(mask_texCoords + da * ring), mask_channelValue(mask_texCoords - da * ring)),
        min(mask_channelValue(mask_texCoords + db * ring), mask_channelValue(mask_texCoords - db * ring))
      )
    ));
  }
  vec2 spacing = mask_tapSpacing();
  if (near < 1.0) {
    // the smoothed mask (smooth-mask.ts): 0 in the water, 1 on land
    float nearest = min(
      min(
        min(mask_smoothValue(mask_texCoords + dx, spacing), mask_smoothValue(mask_texCoords - dx, spacing)),
        min(mask_smoothValue(mask_texCoords + dy, spacing), mask_smoothValue(mask_texCoords - dy, spacing))
      ),
      min(
        min(mask_smoothValue(mask_texCoords + da, spacing), mask_smoothValue(mask_texCoords - da, spacing)),
        min(mask_smoothValue(mask_texCoords + db, spacing), mask_smoothValue(mask_texCoords - db, spacing))
      )
    );
    float edge = 1.0 - smoothstep(0.15, 0.85, nearest);
    fragColor.rgb = mix(fragColor.rgb, coast.color.rgb, coast.color.a * edge);
  }
  // The soft edge of the cut (smooth-mask.ts). Set here: where the basemap
  // is draped on the mesh, deck.gl's terrain hook returns before the mask's
  // own can run.
  fragColor.a = mask_coverage;
}
`,
      },
    }
  }

  draw(opts: Parameters<SimpleMeshLayer["draw"]>[0]) {
    const {
      coastColor = [0, 0, 0, 0],
      coastWidth = 1.5,
      relief = 1,
      shoreTaper = 0,
    } = this.props
    const model = (
      this.state as {
        model?: {
          shaderInputs: { setProps: (props: Record<string, unknown>) => void }
        }
      }
    ).model
    model?.shaderInputs.setProps({
      coast: {
        color: coastColor.map((c) => c / 255),
        width: coastWidth,
        relief,
        taper: shoreTaper,
        lowZ: LOW_GROUND_Z * relief,
      },
    })
    super.draw(opts)
  }
}

// ─── the sea floor mesh ──────────────────────────────────────────────────────

/** How the sea floor is coloured; see bathymetry.ts */
export interface SeaFloorLook {
  floorColor: RGB
  /** The water's colour as it is on screen (it is not lit again) */
  waterColor: RGB
  tint: WaterTint
  /**
   * For a field of one depth (100 m, say): drawn only where the floor is at
   * least this deep, m, so its edge is the floor's own and not the model's
   * coarse cells. The bare floor shows where it is shallower. 0: everywhere.
   */
  fieldMinDepth?: number
}

/** How much of the floor's shading falls on a field drawn on it, 0 - 1 */
const FIELD_RELIEF_SHADE = 0.7

const FLOOR_NORMALS_GLSL = `\
normals_commonspace = project_normal(vec3(normals.xy * seaFloor.floorColor.a, normals.z));
`

const seaFloorUniformBlock = `\
layout(std140) uniform seaFloorUniforms {
  vec4 floorColor;
  vec4 waterColor;
  // share of water at the shore, share at depth, depth of the fade (m)
  vec4 tint;
} seaFloor;
`

const seaFloorUniforms = {
  name: "seaFloor",
  vs: seaFloorUniformBlock,
  fs: seaFloorUniformBlock,
  uniformTypes: {
    floorColor: "vec4<f32>",
    waterColor: "vec4<f32>",
    tint: "vec4<f32>",
  },
} as const

/**
 * One tile of sea floor, seen through water. The mesh's vertex colour is
 * not a colour but the depth in metres (terrain-pipeline.ts); the fragment
 * shader lights the bare floor like the land, then mixes in the water
 * colour by depth. The water is painted into the floor rather than drawn
 * as a second, blended surface above it: one opaque pass, no sorting
 * against the data, and a look that does not change with the camera angle.
 */
class SeaFloorMeshLayer extends SimpleMeshLayer<
  unknown,
  { look: SeaFloorLook; relief?: number }
> {
  static layerName = "SeaFloorMeshLayer"
  static defaultProps = { look: { type: "object", value: null } } as never

  getShaders() {
    const shaders = super.getShaders()
    return {
      ...shaders,
      modules: [...shaders.modules, seaFloorUniforms],
      inject: {
        ...shaders.inject,
        // slopes follow the z scale, as on the land (see LandMeshLayer)
        "vs:#main-end": FLOOR_NORMALS_GLSL,
        "fs:#main-end": `\
if (!bool(picking.isActive)) {
  float depth = max(vColor.r, 0.0);
  vec3 steep = normalize(vec3(normal.xy * seaFloor.tint.w, normal.z));
  vec3 bare = lighting_getLightColor(seaFloor.floorColor.rgb, cameraPosition, position_commonspace.xyz, steep);
  float water = mix(seaFloor.tint.y, seaFloor.tint.x, exp(-depth / seaFloor.tint.z));
  fragColor = vec4(mix(bare, seaFloor.waterColor.rgb, water), 1.0);
}
`,
      },
    }
  }

  draw(opts: Parameters<SimpleMeshLayer["draw"]>[0]) {
    const { floorColor, waterColor, tint } = this.props.look
    const model = (
      this.state as {
        model?: {
          shaderInputs: { setProps: (props: Record<string, unknown>) => void }
        }
      }
    ).model
    model?.shaderInputs.setProps({
      seaFloor: {
        // alpha carries the z scale the mesh is drawn at
        floorColor: [...floorColor.map((c) => c / 255), this.props.relief ?? 1],
        waterColor: [...waterColor.map((c) => c / 255), 1],
        tint: [tint.shallow, tint.deep, tint.fadeDepthM, FLOOR_SHADING_BOOST],
      },
    })
    super.draw(opts)
  }
}

// ─── the tiled layer ─────────────────────────────────────────────────────────

const fieldPlaceBlock = `\
layout(std140) uniform fieldPlaceUniforms {
  vec4 extent;
  float minDepth;
} fieldPlace;
`

const fieldPlaceUniforms = {
  name: "fieldPlace",
  vs: fieldPlaceBlock,
  fs: fieldPlaceBlock,
  uniformTypes: { extent: "vec4<f32>", minDepth: "f32" },
} as const

/** A field for the sea floor to wear, and where its grid lies */
export interface FloorField {
  spec: FieldSpec
  textures: FieldTextures
  /** x of the west edge, y of the north edge, width, height: mesh units */
  extent: [number, number, number, number]
}

/**
 * The sea floor with a gridded field drawn on it in place of the bare
 * floor: for values that belong to the bottom (oxygen in the deepest
 * layer), which are then seen on the relief they lie on. The colours are
 * the field layer's own (field-layer.ts), shaded by the floor's slopes at
 * part strength so they can still be read against the colour bar. Where the
 * field has no value the plain floor shows.
 */
class FieldFloorMeshLayer extends SimpleMeshLayer<
  unknown,
  { look: SeaFloorLook; field: FloorField; relief?: number }
> {
  static layerName = "FieldFloorMeshLayer"
  static defaultProps = {
    look: { type: "object", value: null },
    field: { type: "object", value: null },
  } as never

  getShaders() {
    const shaders = super.getShaders()
    return {
      ...shaders,
      modules: [
        ...shaders.modules,
        seaFloorUniforms,
        fieldUniforms,
        fieldPlaceUniforms,
      ],
      inject: {
        ...shaders.inject,
        "vs:#decl": `out vec2 vFieldUv;`,
        // The mesh's positions are Web Mercator, like the field's rectangle
        "vs:#main-end": `${FLOOR_NORMALS_GLSL}\
vFieldUv = vec2(
  (positions.x - fieldPlace.extent.x) / fieldPlace.extent.z,
  (fieldPlace.extent.y - positions.y) / fieldPlace.extent.w
);
`,
        "fs:#decl": `in vec2 vFieldUv;\n${FIELD_GLSL}`,
        "fs:#main-end": `\
if (!bool(picking.isActive)) {
  float depth = max(vColor.r, 0.0);
  vec3 steep = normalize(vec3(normal.xy * seaFloor.tint.w, normal.z));
  vec3 bare = lighting_getLightColor(seaFloor.floorColor.rgb, cameraPosition, position_commonspace.xyz, steep);
  float water = mix(seaFloor.tint.y, seaFloor.tint.x, exp(-depth / seaFloor.tint.z));
  fragColor = vec4(mix(bare, seaFloor.waterColor.rgb, water), 1.0);

  vec4 data;
  bool inside = vFieldUv.x >= 0.0 && vFieldUv.x <= 1.0 && vFieldUv.y >= 0.0 && vFieldUv.y <= 1.0;
  if (inside && depth >= fieldPlace.minDepth && fieldColor(vFieldUv, data)) {
    // Brightness of this slope relative to level ground
    float lit = lighting_getLightColor(vec3(1.0), cameraPosition, position_commonspace.xyz, steep).g;
    float level = lighting_getLightColor(vec3(1.0), cameraPosition, position_commonspace.xyz, vec3(0.0, 0.0, 1.0)).g;
    float shade = mix(1.0, lit / max(level, 1e-3), ${FIELD_RELIEF_SHADE.toFixed(2)});
    fragColor.rgb = mix(fragColor.rgb, clamp(data.rgb * shade, 0.0, 1.0), data.a);
  }
}
`,
      },
    }
  }

  draw(opts: Parameters<SimpleMeshLayer["draw"]>[0]) {
    const { look, field } = this.props
    if (!field.textures.hasValues) return
    const model = (
      this.state as {
        model?: {
          shaderInputs: { setProps: (props: Record<string, unknown>) => void }
        }
      }
    ).model
    model?.shaderInputs.setProps({
      seaFloor: {
        // alpha carries the z scale the mesh is drawn at
        floorColor: [...look.floorColor.map((c) => c / 255), this.props.relief ?? 1],
        waterColor: [...look.waterColor.map((c) => c / 255), 1],
        tint: [
          look.tint.shallow,
          look.tint.deep,
          look.tint.fadeDepthM,
          FLOOR_SHADING_BOOST,
        ],
      },
      field: field.textures.uniforms(
        field.spec,
        this.context.device.canvasContext?.cssToDeviceRatio() ?? 1
      ),
      fieldPlace: { extent: field.extent, minDepth: look.fieldMinDepth ?? 0 },
    })
    super.draw(opts)
  }
}

export interface TerrainTilesLayerProps {
  /** Tile URL template */
  elevationData: string
  /**
   * Whether the tile set has a manifest (see terrain-manifest.ts). Passed in
   * so that the tiles are chosen again when the answer arrives.
   */
  mode: TerrainMode["status"]
  /** west, south, east, north */
  extent: [number, number, number, number]
  color: RGB
  coastColor: RGBA
  material: unknown
  /** Id of the mask layer holding the sea (water-mask.ts) */
  seaMaskId: string
  /**
   * The zoom deck.gl would draw a new tile's draped basemap at:
   * ceil(camera zoom + 0.5). See `needsSharperCover`.
   */
  detailZoom: number
  /**
   * Draw the sea floor instead of the land (tile sets with bathymetry
   * only), looking like this.
   */
  seaFloor?: SeaFloorLook | null
  /** The land's heights are multiplied by this; see `reliefForZoom` */
  relief?: number
  /**
   * With `seaFloor`: a field to draw on the floor instead of leaving it
   * bare (see FieldFloorMeshLayer). Give the same props a flat field layer
   * would get.
   */
  floorField?: FieldSpec | null
}

/**
 * How tall the land is drawn at a camera zoom, relative to the mesh (which
 * is built at TERRAIN_EXAGGERATION, twice true height). A regional view
 * needs that much or the mountains read as flat. Close up it does harm:
 * ground cut by many small ravines (the Willapa Hills, say) becomes a field
 * of needles that look like trees. So the exaggeration fades out as the
 * camera closes in, to true height from deck.gl zoom 12. In steps, so that
 * zooming does not rebuild every tile's layer on every frame.
 */
export function reliefForZoom(zoom: number) {
  const t = Math.min(1, Math.max(0, (zoom - 9) / 3))
  return Math.round((1 - 0.5 * t) * 20) / 20
}

/**
 * deck.gl paints the draped basemap into one texture per terrain tile, once,
 * at the camera zoom of that moment. A tile that stays on screen while the
 * camera zooms far past it (inland, or anywhere past the tile set's last
 * zoom) keeps that texture, stretched: the blocky look at close range. Such
 * a tile is given a different layer id, which makes deck.gl paint its
 * texture again at the new zoom. (Once is enough: the texture size is capped
 * two zooms past the tile.)
 */
export const needsSharperCover = (tileZoom: number, detailZoom: number) =>
  detailZoom - (tileZoom + 1) >= 1

interface DeckMesh {
  attributes: {
    POSITION: { value: Float32Array; size: 3 }
    NORMAL: { value: Float32Array; size: 3 }
    TEXCOORD_0: { value: Float32Array; size: 2 }
    COLOR_0?: { value: Float32Array; size: 3 }
  }
  indices: { value: Uint32Array; size: 1 }
  header: {
    boundingBox: [[number, number, number], [number, number, number]]
  }
  triangles: number
}

export function toDeckMesh(
  mesh: TileMesh,
  [minX, minY, maxX, maxY]: [number, number, number, number]
): DeckMesh {
  return {
    attributes: {
      POSITION: { value: mesh.positions, size: 3 },
      NORMAL: { value: mesh.normals, size: 3 },
      TEXCOORD_0: { value: mesh.texCoords, size: 2 },
      ...(mesh.depths && { COLOR_0: { value: mesh.depths, size: 3 } }),
    },
    indices: { value: mesh.indices, size: 1 },
    header: {
      boundingBox: [
        [minX, minY, mesh.minZ],
        [maxX, maxY, mesh.maxZ],
      ],
    },
    triangles: mesh.triangles,
  }
}

interface TileHeader {
  index: TileIndex
  bbox: { west: number; south: number; east: number; north: number }
  signal?: AbortSignal
  content?: DeckMesh | null
}

const DUMMY_DATA = [1]
const seaClip = [new SmoothMaskExtension()]

const tileUrl = (template: string, { x, y, z }: TileIndex) =>
  template
    .replace("{z}", String(z))
    .replace("{x}", String(x))
    .replace("{y}", String(y))

const defaultProps: DefaultProps<TerrainTilesLayerProps> = {
  elevationData: { type: "object", value: "" as never },
  mode: { type: "object", value: "pending" as never },
  extent: { type: "array", value: [-180, -85, 180, 85], compare: true },
  color: { type: "color", value: [255, 255, 255] },
  coastColor: { type: "color", value: [0, 0, 0, 0] },
  material: { type: "object", value: true as never },
  seaMaskId: { type: "object", value: "" as never },
  detailZoom: { type: "number", value: 0 },
  seaFloor: { type: "object", value: null },
}

/**
 * The terrain as a layer: tiles chosen by ManifestTileset, meshed by the
 * terrain worker, drawn as LandMeshLayers.
 *
 * Takes the place of deck.gl's TerrainLayer, which loads every tile through
 * a loaders.gl worker or on the main thread, at one mesh error and one zoom
 * rule for the whole map, and (in 9.4) does not pass a new `color` to tiles
 * that are already loaded. Here the colours are update triggers of the tile
 * sublayers, so a theme switch re-colours the cached meshes without fetching
 * or meshing anything again.
 */
export class TerrainTilesLayer extends CompositeLayer<TerrainTilesLayerProps> {
  static layerName = "TerrainTilesLayer"
  static defaultProps = defaultProps

  declare state: { zRange?: [number, number] | null; floorField?: FloorField }

  updateState({ props, oldProps }: UpdateParameters<this>) {
    if (props.mode !== oldProps.mode || props.elevationData !== oldProps.elevationData)
      this.setState({ zRange: null })
    this.updateFloorField()
  }

  /**
   * The field's textures live here, once, for all the tiles. The tiles'
   * layers hold this one object and read it when they draw, so a new time
   * step or blend redraws them without rebuilding a layer.
   */
  private updateFloorField() {
    const spec = this.props.seaFloor ? this.props.floorField : null
    const current = this.state.floorField
    if (!spec) {
      if (current) {
        current.textures.destroy()
        this.setState({ floorField: undefined })
      }
      return
    }
    const { viewport } = this.context
    const { west, south, east, north } = spec.grid.bounds
    const [x0, y0] = viewport.projectFlat([west, south])
    const [x1, y1] = viewport.projectFlat([east, north])
    const extent: FloorField["extent"] = [x0, y1, x1 - x0, y1 - y0]
    if (current) {
      current.spec = spec
      current.extent = extent
    } else {
      this.setState({
        floorField: { spec, extent, textures: new FieldTextures() },
      })
    }
    this.state.floorField!.textures.update(this.context.device, spec)
    this.setNeedsRedraw()
  }

  finalizeState(context: Parameters<CompositeLayer["finalizeState"]>[0]) {
    this.state.floorField?.textures.destroy()
    super.finalizeState(context)
  }

  private async loadTile(tile: TileHeader) {
    const { elevationData, seaFloor } = this.props
    const mode = getTerrainMode()
    const kind =
      mode.status === "v2" ? tileKind(mode.manifest, tile.index) : null
    const exists = kind !== "."
    // No floor to draw under a tile that is all land, or beyond the tiles
    if (seaFloor && (kind === null || kind === "L" || kind === "."))
      return null
    const { viewport } = this.context
    const [minX, minY] = viewport.projectFlat([tile.bbox.west, tile.bbox.south])
    const [maxX, maxY] = viewport.projectFlat([tile.bbox.east, tile.bbox.north])
    const bounds: [number, number, number, number] = [minX, minY, maxX, maxY]
    const encoding = mode.manifest?.encoding ?? encodingOf(elevationData)
    const mesh = await loadTerrainTile(
      {
        url: exists
          ? tileUrl(tileTemplate(elevationData, mode.manifest), tile.index)
          : null,
        encoding,
        bounds,
        // The first tile set's PNGs need despiking; hq16 tiles are clean
        legacy: mode.status === "legacy" && encoding === "terrarium",
        meshMaxError:
          meshErrorForZoom(tile.index.z) / (seaFloor ? FLOOR_ERROR_DIVISOR : 1),
        surface: seaFloor ? "floor" : "land",
      },
      tile.signal
    )
    return toDeckMesh(mesh, bounds)
  }

  private renderTile(
    props: LayerProps & { id: string; data: DeckMesh | null; tile: TileHeader }
  ) {
    const { data: mesh, tile } = props
    if (!mesh) return null
    const {
      color,
      coastColor,
      material,
      seaMaskId,
      detailZoom,
      seaFloor,
      relief = 1,
    } = this.props
    const floorField = (this.state as { floorField?: FloorField }).floorField
    if (seaFloor && floorField)
      return new FieldFloorMeshLayer(props as never, {
        id: `${props.id}-field`,
        data: DUMMY_DATA,
        mesh,
        _instanced: false,
        coordinateSystem: COORDINATE_SYSTEM.CARTESIAN,
        getPosition: () => [0, 0, 0],
        getColor: [255, 255, 255],
        material,
        look: seaFloor,
        field: floorField,
        getScale: [1, 1, relief],
        relief,
        pickable: false,
      } as never)
    if (seaFloor)
      return new SeaFloorMeshLayer(props as never, {
        data: DUMMY_DATA,
        mesh,
        _instanced: false,
        coordinateSystem: COORDINATE_SYSTEM.CARTESIAN,
        getPosition: () => [0, 0, 0],
        // white: the vertex colour (the depth) reaches the shader as it is
        getColor: [255, 255, 255],
        material,
        look: seaFloor,
        getScale: [1, 1, relief],
        relief,
        pickable: false,
      } as never)
    const sharper = needsSharperCover(tile.index.z, detailZoom)
    return new LandMeshLayer(props as never, {
      id: sharper ? `${props.id}-sharper` : props.id,
      data: DUMMY_DATA,
      mesh,
      _instanced: false,
      coordinateSystem: COORDINATE_SYSTEM.CARTESIAN,
      getPosition: () => [0, 0, 0],
      getColor: color,
      getScale: [1, 1, relief],
      relief,
      // a tile pixel is 2 / 2^z of the 512-unit world
      shoreTaper: (SHORE_TAPER_PX * 2) / 2 ** tile.index.z,
      material,
      coastColor,
      extensions: seaClip,
      maskId: seaMaskId,
      // drawn where the sea is not, decided per pixel (the default for a
      // mesh layer is to keep or drop the whole mesh by where it is placed)
      maskInverted: true,
      maskByInstance: false,
    } as never)
  }

  // The tallest and lowest ground in view, which deck.gl needs to choose
  // tiles correctly when the camera is tilted
  private onViewportLoad(tiles: TileHeader[]) {
    let min = Infinity
    let max = -Infinity
    for (const { content } of tiles) {
      if (!content) continue
      min = Math.min(min, content.header.boundingBox[0][2])
      max = Math.max(max, content.header.boundingBox[1][2])
    }
    const { zRange } = this.state
    if (min <= max && (!zRange || min < zRange[0] || max > zRange[1]))
      this.setState({ zRange: [min, max] })
  }

  renderLayers(): Layer {
    const {
      elevationData,
      mode,
      extent,
      color,
      coastColor,
      seaMaskId,
      detailZoom,
      seaFloor,
      relief = 1,
    } = this.props
    return new TileLayer(
      this.getSubLayerProps({ id: "tiles" }),
      {
        TilesetClass: seaFloor ? SeaFloorTileset : ManifestTileset,
        getTileData: this.loadTile.bind(this),
        renderSubLayers: this.renderTile.bind(this),
        onViewportLoad: this.onViewportLoad.bind(this),
        updateTriggers: {
          getTileData: [elevationData, mode],
          renderSubLayers: seaFloor
            ? [
                !!this.state.floorField,
                relief,
                ...seaFloor.floorColor,
                ...seaFloor.waterColor,
                ...Object.values(seaFloor.tint),
              ]
            : [...color, ...coastColor, seaMaskId, detailZoom, relief],
        },
        zRange: this.state.zRange || null,
        extent,
        // ManifestTileset decides the zooms
        minZoom: 0,
        maxZoom: null,
        // Until a tile and its siblings have loaded, keep showing its parent
        refinementStrategy: "no-overlap",
        // Tiles being fetched or waiting for the worker at once. The worker
        // meshes one at a time, so more would only queue up there, where a
        // tile that has left the view can no longer be skipped.
        maxRequests: 6,
        debounceTime: TILE_DEBOUNCE_MS,
      } as never
    )
  }
}
