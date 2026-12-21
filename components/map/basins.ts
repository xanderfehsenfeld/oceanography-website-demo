import type { WaterRegion } from "@/lib/places/regions"

export type RGB = [number, number, number]

/** One of the areas Puget Sound is divided into */
export interface BasinArea {
  id: string
  name: string
  kind: "basin" | "strait"
  /** Where its name goes: on the land beside it, not to hide the water */
  lat: number
  lng: number
  light: RGB
  dark: RGB
  /**
   * [longitude, latitude] corners of the line drawn round it, after the
   * diagram this map replaces. It runs over land, so it need not follow the
   * shore: it only has to hold the area's water and none of the others'.
   */
  outline: [number, number][]
}

/**
 * The areas "Changes in Puget Sound Waters" speaks of. Neighbours' colours
 * are told apart by readers with colour-blindness too; the names are on the
 * map as well, so that nothing rests on colour alone.
 */
export const BASIN_AREAS: BasinArea[] = [
  {
    id: "hood-canal",
    name: "Hood Canal",
    kind: "basin",
    lat: 47.62,
    lng: -123.08,
    light: [37, 125, 224],
    dark: [51, 140, 237],
    outline: [
      [-122.8, 47.89],
      [-122.7, 47.888],
      [-122.66, 47.916],
      [-122.648, 47.926],
      [-122.61, 47.935],
      [-122.598, 47.915],
      [-122.568, 47.9],
      [-122.55, 47.85],
      [-122.562, 47.812],
      [-122.605, 47.797],
      [-122.685, 47.768],
      [-122.705, 47.72],
      [-122.72, 47.66],
      [-122.775, 47.61],
      [-122.8, 47.455],
      [-122.845, 47.423],
      [-122.93, 47.362],
      [-123.178, 47.273],
      [-123.215, 47.368],
      [-123.11, 47.63],
      [-122.926, 47.854],
    ],
  },
  {
    id: "main-basin",
    name: "Main Basin",
    kind: "basin",
    lat: 47.72,
    lng: -122.27,
    light: [242, 166, 0],
    dark: [210, 142, 5],
    outline: [
      [-122.602, 47.938],
      [-122.542, 47.976],
      [-122.532, 48.0],
      [-122.44, 48.003],
      [-122.382, 47.935],
      [-122.382, 47.897],
      [-122.3, 47.862],
      [-122.325, 47.68],
      [-122.312, 47.6],
      [-122.306, 47.45],
      [-122.293, 47.34],
      [-122.331, 47.25],
      [-122.45, 47.22],
      [-122.518, 47.285],
      [-122.54, 47.319],
      [-122.562, 47.337],
      [-122.6, 47.342],
      [-122.604, 47.49],
      [-122.735, 47.516],
      [-122.728, 47.643],
      [-122.692, 47.7],
      [-122.675, 47.758],
      [-122.592, 47.788],
      [-122.548, 47.805],
      [-122.532, 47.85],
      [-122.556, 47.905],
      [-122.59, 47.918],
    ],
  },
  {
    id: "whidbey-basin",
    name: "Whidbey Basin",
    kind: "basin",
    lat: 48.2,
    lng: -122.3,
    light: [106, 76, 226],
    dark: [152, 135, 239],
    outline: [
      [-122.624, 48.43],
      [-122.6, 48.455],
      [-122.53, 48.453],
      [-122.5, 48.44],
      [-122.306, 48.385],
      [-122.313, 48.236],
      [-122.286, 48.147],
      [-122.247, 48.1],
      [-122.155, 48.029],
      [-122.2, 47.94],
      [-122.285, 47.866],
      [-122.374, 47.902],
      [-122.374, 47.945],
      [-122.43, 48.012],
      [-122.548, 48.01],
      [-122.568, 48.06],
      [-122.588, 48.15],
      [-122.605, 48.184],
      [-122.656, 48.199],
      [-122.736, 48.214],
      [-122.755, 48.246],
      [-122.672, 48.392],
      [-122.668, 48.411],
    ],
  },
  {
    id: "south-sound",
    name: "South Sound",
    kind: "basin",
    lat: 47.1,
    lng: -122.46,
    light: [0, 138, 23],
    dark: [10, 172, 35],
    outline: [
      [-122.623, 47.435],
      [-122.8, 47.427],
      [-122.87, 47.378],
      [-123.112, 47.264],
      [-123.178, 47.16],
      [-123.046, 47.02],
      [-122.76, 47.03],
      [-122.57, 47.093],
      [-122.55, 47.23],
      [-122.592, 47.249],
      [-122.59, 47.285],
      [-122.612, 47.333],
    ],
  },
  {
    id: "admiralty-inlet",
    name: "Admiralty Inlet",
    kind: "strait",
    lat: 47.96,
    lng: -122.91,
    light: [0, 184, 148],
    dark: [0, 168, 136],
    outline: [
      [-122.77, 48.225],
      [-122.735, 48.207],
      [-122.66, 48.192],
      [-122.612, 48.177],
      [-122.596, 48.15],
      [-122.577, 48.06],
      [-122.556, 48.008],
      [-122.55, 47.98],
      [-122.607, 47.943],
      [-122.65, 47.932],
      [-122.665, 47.921],
      [-122.7, 47.896],
      [-122.78, 48.0],
      [-122.82, 48.09],
      [-122.82, 48.115],
      [-122.765, 48.145],
    ],
  },
  {
    id: "tacoma-narrows",
    name: "Tacoma Narrows",
    kind: "strait",
    lat: 47.22,
    lng: -122.32,
    light: [238, 127, 172],
    dark: [226, 77, 139],
    outline: [
      [-122.584, 47.335],
      [-122.565, 47.332],
      [-122.546, 47.316],
      [-122.524, 47.285],
      [-122.525, 47.236],
      [-122.546, 47.235],
      [-122.584, 47.252],
      [-122.58, 47.285],
    ],
  },
]

/** The area a named water is part of; null outside Puget Sound. */
export function basinAreaOf(region: WaterRegion | null): BasinArea | null {
  // The region data counts the Narrows as the start of South Sound
  const name = region?.name === "Tacoma Narrows" ? region.name : region?.basin
  return BASIN_AREAS.find((area) => area.name === name) ?? null
}

/** The area whose outline a point is inside, on land or water. */
export function basinAreaAt(lng: number, lat: number): BasinArea | null {
  const inside = ({ outline }: BasinArea) => {
    let odd = false
    outline.forEach(([x1, y1], i) => {
      const [x0, y0] = outline[(i || outline.length) - 1]
      if (
        y0 > lat !== y1 > lat &&
        lng < x0 + ((lat - y0) * (x1 - x0)) / (y1 - y0)
      )
        odd = !odd
    })
    return odd
  }
  return BASIN_AREAS.find(inside) ?? null
}
