import { area, line } from "d3"

const HOUR_MS = 3_600_000
/** The drawing's own units; it is stretched to the slider's width */
const WIDTH = 1000
const HEIGHT = 26
const PAD = 2

/**
 * The tide over a slider that moves through time: the sea level, with the
 * nights shaded and the time (or span of time) chosen marked. It lines up
 * with the middle of the slider's thumb, so it goes directly above one.
 */
export default function SliderTide({
  zeta,
  start,
  from,
  to,
  chosen: [a, b],
  nights,
}: {
  /** sea level, hourly */
  zeta: number[]
  /** UTC ms of the first of them */
  start: number
  /** UTC ms at the slider's two ends */
  from: number
  to: number
  /** UTC ms chosen: from the first to the second, or one time twice */
  chosen: [number, number]
  nights?: [number, number][]
}) {
  const points = zeta
    .map((z, h) => ({ z, t: start + h * HOUR_MS }))
    // one more at either side, so that the line reaches both ends
    .filter((p) => p.t > from - HOUR_MS && p.t < to + HOUR_MS)
  const levels = points.map((p) => p.z).filter((z) => z === z)
  if (to <= from || levels.length < 2) return null
  const low = Math.min(...levels)
  const span = Math.max(...levels) - low || 1

  const x = (t: number) => ((t - from) / (to - from)) * WIDTH
  const inside = (t: number) => Math.min(WIDTH, Math.max(0, x(t)))
  const y = (z: number) =>
    HEIGHT - PAD - ((z - low) / span) * (HEIGHT - 2 * PAD)
  const defined = (p: { z: number }) => p.z === p.z

  return (
    // The slider's thumb is 35px wide and stays within its ends
    <div className="px-[17.5px]" aria-hidden data-testid="slider-tide">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        className="block h-[26px] w-full overflow-hidden"
      >
        {nights?.map(([n0, n1]) => (
          <rect
            key={n0}
            x={inside(n0)}
            width={Math.max(0, inside(n1) - inside(n0))}
            height={HEIGHT}
            className="fill-map-panel-foreground/[0.07]"
          />
        ))}
        <path
          d={
            area<{ z: number; t: number }>()
              .defined(defined)
              .x((p) => x(p.t))
              .y0(HEIGHT)
              .y1((p) => y(p.z))(points) ?? ""
          }
          className="fill-map-panel-foreground/15"
        />
        {b > a && (
          <rect
            x={inside(a)}
            width={inside(b) - inside(a)}
            height={HEIGHT}
            className="fill-control-accent/20"
          />
        )}
        <path
          d={
            line<{ z: number; t: number }>()
              .defined(defined)
              .x((p) => x(p.t))
              .y((p) => y(p.z))(points) ?? ""
          }
          fill="none"
          vectorEffect="non-scaling-stroke"
          strokeWidth={1.25}
          strokeLinejoin="round"
          className="stroke-map-panel-foreground/80"
        />
        {(b > a ? [a, b] : [a]).map((t) => (
          <line
            key={t}
            x1={inside(t)}
            x2={inside(t)}
            y1={0}
            y2={HEIGHT}
            vectorEffect="non-scaling-stroke"
            strokeWidth={1.5}
            className="stroke-map-panel-foreground"
          />
        ))}
      </svg>
    </div>
  )
}
