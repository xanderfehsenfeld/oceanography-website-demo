import type { Layer } from "@deck.gl/core"
import { LineLayer, ScatterplotLayer } from "@deck.gl/layers"

import { depthZ } from "./terrain"

/** Water that was sampled at one place, from the surface down */
export interface CastColumn {
  lng: number
  lat: number
  /** Where a bottle was closed, m, shallowest first */
  depths: readonly number[]
}

/** One bottle of a cast. The rest of the cast is kept, to be pointed at. */
type Bead = CastColumn & { depth: number }

/**
 * Not hidden by the sea floor: it is drawn many times too tall, so the wall
 * of a narrow inlet would stand before every cast in it.
 */
const ON_TOP = { depthCompare: "always", depthWriteEnabled: false } as const

/**
 * From further away than this (deck.gl's zoom) the bottles of a cast are nearer
 * to each other than a ball is wide, so there is only the line. The balls fade
 * in over the next half zoom.
 */
const BEADS_FROM_ZOOM = 11.5
export const beadOpacity = (zoom: number) =>
  Math.min(1, Math.max(0, (zoom - BEADS_FROM_ZOOM) / 0.5))

const beadsOf = new WeakMap<readonly CastColumn[], Bead[]>()

/** Every bottle of some casts. The same list each time for the same casts:
 * the map asks at every frame that the camera moves. */
export function castBeads(casts: readonly CastColumn[]): Bead[] {
  let beads = beadsOf.get(casts)
  if (!beads) {
    beads = casts.flatMap((cast) =>
      cast.depths.map((depth) => ({ ...cast, depth }))
    )
    beadsOf.set(casts, beads)
  }
  return beads
}

/** Dots that face the reader, shaded as balls lit from the upper left */
class BeadLayer extends ScatterplotLayer<Bead> {
  static layerName = "BeadLayer"

  getShaders() {
    const shaders = super.getShaders()
    return {
      ...shaders,
      inject: {
        ...shaders.inject,
        "fs:DECKGL_FILTER_COLOR": `\
vec3 bead_normal = vec3(geometry.uv, sqrt(max(0.0, 1.0 - dot(geometry.uv, geometry.uv))));
float bead_light = max(0.0, dot(bead_normal, normalize(vec3(-0.5, 0.6, 0.75))));
color.rgb = color.rgb * (0.4 + 0.65 * bead_light) + 0.5 * pow(bead_light, 12.0);
`,
      },
    }
  }
}

/**
 * Casts below the surface, for maps that show the sea floor: a line down to
 * the deepest bottle, and close up a ball at each. What marks the cast at the surface
 * is up to the map, and goes over these.
 */
export function castColumnLayers({
  id,
  casts,
  color,
  radius,
  width = 1.5,
  zoom,
  pickable = false,
}: {
  id: string
  casts: readonly CastColumn[]
  color: [number, number, number, number]
  /** Of the balls, px */
  radius: number
  /** Of the line, px */
  width?: number
  /** deck.gl's: the floor is drawn less tall close up */
  zoom: number
  pickable?: boolean
}): Layer[] {
  const [r, g, b, alpha] = color
  // Changes in steps with the zoom, and all depths with it
  const updateTriggers = depthZ(1000, zoom)
  return [
    new LineLayer<CastColumn>({
      id: `${id}-lines`,
      data: casts as CastColumn[],
      getSourcePosition: ({ lng, lat }) => [lng, lat, 0],
      getTargetPosition: ({ lng, lat, depths }) => [
        lng,
        lat,
        depths.length ? depthZ(depths[depths.length - 1], zoom) : 0,
      ],
      getColor: [r, g, b, alpha * 0.8],
      getWidth: width,
      widthUnits: "pixels",
      updateTriggers: { getTargetPosition: updateTriggers },
      pickable,
      parameters: ON_TOP,
    }),
    new BeadLayer({
      id: `${id}-beads`,
      data: castBeads(casts),
      getPosition: ({ lng, lat, depth }) => [lng, lat, depthZ(depth, zoom)],
      visible: beadOpacity(zoom) > 0,
      opacity: beadOpacity(zoom),
      getRadius: radius,
      radiusUnits: "pixels",
      billboard: true,
      getFillColor: color,
      updateTriggers: { getPosition: updateTriggers },
      pickable,
      parameters: ON_TOP,
    }),
  ]
}
