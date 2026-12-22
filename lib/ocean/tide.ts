/** m to feet */
export const FEET = 3.28084

/** Sea level (m, hourly) at a fractional hour; NaN outside the series. */
export function tideAt(zeta: ArrayLike<number>, hour: number): number {
  if (!(hour >= 0) || hour > zeta.length - 1) return NaN
  const i = Math.floor(hour)
  const w = hour - i
  return w === 0 ? zeta[i] : zeta[i] + (zeta[i + 1] - zeta[i]) * w
}

/** "+3.1 ft" */
export const signedFeet = (ft: number) =>
  `${ft >= 0 ? "+" : "−"}${Math.abs(ft).toFixed(1)} ft`

/** ", rising" or ", falling": the tide over the next hour */
export function tideTrend(zeta: ArrayLike<number> | undefined, hour: number) {
  if (!zeta) return ""
  const change = tideAt(zeta, hour + 1) - tideAt(zeta, hour)
  if (!(Math.abs(change) >= 0.01)) return ""
  return change > 0 ? ", rising" : ", falling"
}
