/** A picture of a tilted map, and the matrix that places positions on it */
export interface MapPicture {
  width: number
  height: number
  /** 3 x 3, row by row: see scripts/home-media/camera.ts */
  matrix: number[]
}

// Counted from a point in the Salish Sea: positions stay small there, which
// keeps the matrix accurate
const LNG0 = -123
const MERCATOR_Y0 = Math.asinh(Math.tan((48 * Math.PI) / 180))

/** Web Mercator, in units of 100 times a radian, y to the north */
export const toMercator = (lng: number, lat: number): [number, number] => [
  ((lng - LNG0) * Math.PI) / 1.8,
  (Math.asinh(Math.tan((lat * Math.PI) / 180)) - MERCATOR_Y0) * 100,
]

/** Where a position at sea level is on the picture, in its pixels */
export function projectOnPicture(
  { matrix: m }: MapPicture,
  lng: number,
  lat: number
): [number, number] {
  const [x, y] = toMercator(lng, lat)
  const w = m[6] * x + m[7] * y + m[8]
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w]
}
