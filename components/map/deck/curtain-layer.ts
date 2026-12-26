import {
  Layer,
  project32,
  type DefaultProps,
  type UpdateParameters,
} from "@deck.gl/core"
import { Model } from "@luma.gl/engine"

import type { ColorScale } from "@/lib/ocean/colormap"
import { SECTION_LAYERS, type DrawnSection } from "@/lib/ocean/draw-section"

import { depthZ, reliefForZoom } from "./terrain"

/**
 * A cross-section standing in the sea like a curtain, from the surface to the
 * sea floor: the mesh of the section's stations and depths, coloured as the
 * plot beside it is (section-plot.tsx). Its depths are drawn on the scale of
 * the map's own sea floor (`depthZ`), so it ends where that floor is. Even so
 * it would be a thin ribbon under most lines: the map draws floor and curtain
 * deeper still while there is one (`depthScaleOf`).
 *
 * It is seen through the land and the slopes in front of it, which would hide
 * most of a section across a narrow inlet. So nothing sorts its parts but the
 * order they are drawn in: from the back to the front (`curtainOrder`).
 */

type Texture = ReturnType<
  NonNullable<Layer["context"]>["device"]["createTexture"]
>

interface CurtainLayerProps {
  section: DrawnSection
  /** One value per station and depth, as `section.depths` */
  values: Float32Array
  valuesNext?: Float32Array | null
  blend?: number
  scale: ColorScale
  /** As given to the map (DeckMap's `depthScale`) */
  depthScale: number
  /** The camera's bearing in degrees */
  bearing: number
}

/** How tall the curtain is to stand, as a share of its line's length */
const HEIGHT_OF_LENGTH = 0.25
/** In steps, so that the sea floor does not heave while the line is dragged */
const DEPTH_SCALES = [1, 1.5, 2, 3, 4, 6, 8, 12, 16]

/** How many times deeper the map draws its sea floor for a cross-section */
export function depthScaleOf({ km, seabed, deepest }: DrawnSection): number {
  const wanted = HEIGHT_OF_LENGTH * 1000 * km[km.length - 1]
  const scale = wanted / -depthZ(seabed[deepest], 0)
  return DEPTH_SCALES.findLast((step) => step <= scale) ?? DEPTH_SCALES[0]
}

const uniformBlock = `\
layout(std140) uniform curtainUniforms {
  float relief;
  float blend;
  vec2 domain;
} curtain;
`

const curtainUniforms = {
  name: "curtain",
  vs: uniformBlock,
  fs: `${uniformBlock}
uniform sampler2D colorsTexture;
`,
  uniformTypes: { relief: "f32", blend: "f32", domain: "vec2<f32>" },
} as const

const VERTEX_SHADER = `\
#version 300 es
#define SHADER_NAME curtain-vertex-shader

in vec3 positions;
in float shownValues;
in float laterValues;
out float vValue;

void main(void) {
  geometry.worldPosition = vec3(positions.xy, positions.z * curtain.relief);
  gl_Position = project_position_to_clipspace(
    geometry.worldPosition, vec3(0.0), vec3(0.0), geometry.position
  );
  DECKGL_FILTER_GL_POSITION(gl_Position, geometry);
  vValue = mix(shownValues, laterValues, curtain.blend);
}
`

const FRAGMENT_SHADER = `\
#version 300 es
#define SHADER_NAME curtain-fragment-shader

precision highp float;

in float vValue;
out vec4 fragColor;

void main(void) {
  float t = clamp(
    (vValue - curtain.domain.x) / (curtain.domain.y - curtain.domain.x), 0.0, 1.0
  );
  vec3 color = texture(colorsTexture, vec2((t * 255.0 + 0.5) / 256.0, 0.5)).rgb;
  fragColor = vec4(color, layer.opacity);
  DECKGL_FILTER_COLOR(fragColor, geometry);
}
`

/** Longitude, latitude and height at relief 1 of every station and depth */
export function curtainPositions(section: DrawnSection): Float32Array {
  const { lon, lat, depths } = section
  // The relief is left to the shader: it changes as the map is zoomed
  const zoomAtFullRelief = 0
  const out = new Float32Array(depths.length * 3)
  for (let i = 0; i < depths.length; i++) {
    const s = Math.floor(i / SECTION_LAYERS)
    out[i * 3] = lon[s]
    out[i * 3 + 1] = lat[s]
    out[i * 3 + 2] = depthZ(depths[i], zoomAtFullRelief)
  }
  return out
}

/** The stretches between two stations, the furthest from the camera first */
export function curtainOrder(section: DrawnSection, bearing: number): number[] {
  const { lon, lat } = section
  const turn = (bearing * Math.PI) / 180
  const east = Math.sin(turn) * Math.cos((lat[0] * Math.PI) / 180)
  const north = Math.cos(turn)
  const away = (s: number) =>
    (lon[s] + lon[s + 1]) * east + (lat[s] + lat[s + 1]) * north
  return Array.from({ length: lon.length - 1 }, (_, s) => s).sort(
    (a, b) => away(b) - away(a)
  )
}

function curtainIndices(section: DrawnSection, bearing: number): Uint32Array {
  const out = new Uint32Array(
    (section.lon.length - 1) * (SECTION_LAYERS - 1) * 6
  )
  let n = 0
  for (const s of curtainOrder(section, bearing)) {
    // On land there is nothing to draw
    if (!section.seabed[s] && !section.seabed[s + 1]) continue
    for (let k = 0; k < SECTION_LAYERS - 1; k++) {
      const a = s * SECTION_LAYERS + k
      const b = a + SECTION_LAYERS
      out.set([a, b, a + 1, a + 1, b, b + 1], n)
      n += 6
    }
  }
  return out.subarray(0, n)
}

/** The order is only worked out again after the camera has turned this far */
const TURN_DEGREES = 5

const defaultProps: DefaultProps<CurtainLayerProps> = {
  section: { type: "object", value: null as never },
  values: { type: "object", value: null as never },
  valuesNext: { type: "object", value: null },
  blend: { type: "number", value: 0 },
  depthScale: { type: "number", value: 1 },
  scale: { type: "object", value: null as never },
  bearing: { type: "number", value: 0 },
}

class CurtainLayer extends Layer<Required<CurtainLayerProps>> {
  static layerName = "CurtainLayer"
  static defaultProps = defaultProps as never

  declare state: {
    model?: Model
    colors?: Texture
    positions?: Float32Array
    indices?: Uint32Array
  }

  getShaders() {
    return super.getShaders({
      vs: VERTEX_SHADER,
      fs: FRAGMENT_SHADER,
      modules: [project32, curtainUniforms],
    })
  }

  initializeState() {
    const attributes = this.getAttributeManager()!
    attributes.remove(["instancePickingColors"])
    // From the layer that is updated, which deck.gl has as `this`. Not from
    // this one: each render makes a new layer, and only the state goes along
    const from = (read: (layer: CurtainLayer) => unknown) =>
      function (this: CurtainLayer, attribute: { value: unknown }) {
        attribute.value = read(this)
      }
    attributes.add({
      indices: {
        size: 1,
        isIndexed: true,
        noAlloc: true,
        update: from((layer) => layer.state.indices),
      },
      positions: {
        size: 3,
        noAlloc: true,
        update: from((layer) => layer.state.positions),
      },
      // deck.gl takes an attribute named as a prop for an old way to pass it
      shownValues: {
        size: 1,
        noAlloc: true,
        update: from((layer) => layer.props.values),
      },
      laterValues: {
        size: 1,
        noAlloc: true,
        update: from((layer) => layer.props.valuesNext ?? layer.props.values),
      },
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
    const isNew = props.section !== oldProps.section
    if (isNew) this.state.positions = curtainPositions(props.section)
    if (isNew || props.bearing !== oldProps.bearing)
      this.state.indices = curtainIndices(props.section, props.bearing)
    if (isNew) attributes.invalidateAll()
    else {
      if (props.bearing !== oldProps.bearing) attributes.invalidate("indices")
      if (props.values !== oldProps.values) attributes.invalidate("shownValues")
      if (
        props.values !== oldProps.values ||
        props.valuesNext !== oldProps.valuesNext
      )
        attributes.invalidate("laterValues")
    }
    if (props.scale !== oldProps.scale) {
      const { lut } = props.scale
      this.state.colors ??= this.context.device.createTexture({
        format: "rgba8unorm",
        width: 256,
        height: 1,
        sampler: { minFilter: "linear", magFilter: "linear" },
      })
      this.state.colors.writeData(
        new Uint8Array(lut.buffer, lut.byteOffset, 1024)
      )
    }
    this.state.model!.setVertexCount(this.state.indices!.length)
  }

  finalizeState(context: Parameters<Layer["finalizeState"]>[0]) {
    this.state.colors?.destroy()
    super.finalizeState(context)
  }

  draw() {
    const { model, colors } = this.state
    const { scale, blend, valuesNext, depthScale } = this.props
    if (!model || !colors) return
    model.shaderInputs.setProps({
      curtain: {
        relief: reliefForZoom(this.context.viewport.zoom) * depthScale,
        blend: valuesNext ? blend : 0,
        domain: scale.domain,
        colorsTexture: colors,
      },
    })
    model.draw(this.context.renderPass)
  }
}

export const curtainLayer = ({
  bearing,
  ...props
}: CurtainLayerProps & { id: string }) =>
  new CurtainLayer({
    ...props,
    bearing: Math.round(bearing / TURN_DEGREES) * TURN_DEGREES,
    pickable: false,
    parameters: {
      depthCompare: "always",
      depthWriteEnabled: false,
      cullMode: "none",
    },
  } as never)
