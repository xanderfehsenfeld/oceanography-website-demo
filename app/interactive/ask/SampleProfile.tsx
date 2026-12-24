import { SAMPLED, type Sample } from "./scenes"

const WIDTH = 240
const HEIGHT = 130
const MARGIN = { top: 6, right: 10, bottom: 18, left: 34 }

const dayFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "long",
  timeZone: "UTC",
})

/** One sample down through the water: what was measured, and the model's line */
export default function SampleProfile({ sample }: { sample: Sample }) {
  const { depths, measured, model, was, station, by } = sample
  const { label, units, digits } = SAMPLED[sample.variable]
  const values = [...measured, ...model.filter((value) => value !== null)]
  const low = Math.min(...values)
  const high = Math.max(...values)
  // At least a few units wide, or two values almost the same look far apart
  const pad = Math.max((high - low) * 0.08, 10 ** -digits)
  const deepest = Math.max(...depths, 1)
  const x = (value: number) =>
    MARGIN.left +
    ((value - low + pad) / (high - low + 2 * pad)) *
      (WIDTH - MARGIN.left - MARGIN.right)
  const y = (depth: number) =>
    MARGIN.top + (depth / deepest) * (HEIGHT - MARGIN.top - MARGIN.bottom)
  const bottom = HEIGHT - MARGIN.bottom
  const line = depths.flatMap((depth, i) => {
    const value = model[i]
    return value === null ? [] : [`${x(value)},${y(depth)}`]
  })
  const format = (value: number) => value.toFixed(digits)

  return (
    <div className="space-y-1">
      <p>
        {dayFormat.format(new Date(sample.day))}
        {station && `, station ${station}`}
        <span className="block opacity-80">{by}</span>
      </p>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="w-full max-w-72"
        role="img"
        aria-label={`${label} by depth. ${depths
          .map(
            (depth, i) =>
              `${Math.round(depth)} m: measured ${format(measured[i])}` +
              (model[i] === null ? "" : `, model ${format(model[i])}`)
          )
          .join("; ")}`}
      >
        <path
          d={`M${MARGIN.left},${MARGIN.top}V${bottom}H${WIDTH - MARGIN.right}`}
          className="fill-none stroke-current opacity-40"
        />
        <g className="fill-current text-[10px]">
          <text x={MARGIN.left - 4} y={MARGIN.top + 6} textAnchor="end">
            0 m
          </text>
          <text x={MARGIN.left - 4} y={bottom} textAnchor="end">
            {Math.round(deepest)} m
          </text>
          <text x={x(low)} y={HEIGHT - 5}>
            {format(low)}
          </text>
          <text x={x(high)} y={HEIGHT - 5} textAnchor="end">
            {format(high)} {units}
          </text>
        </g>
        <polyline
          points={line.join(" ")}
          className="fill-none stroke-sky-600 dark:stroke-sky-400"
          strokeWidth={2}
        />
        {/* With one bottle there is no line */}
        {line.length === 1 && (
          <circle
            cx={line[0].split(",")[0]}
            cy={line[0].split(",")[1]}
            r={4}
            className="fill-none stroke-sky-600 dark:stroke-sky-400"
            strokeWidth={2}
          />
        )}
        {measured.map((value, i) => (
          <circle
            key={i}
            cx={x(value)}
            cy={y(depths[i])}
            r={3.5}
            className="fill-amber-500 stroke-amber-950"
          />
        ))}
      </svg>
      <p className="flex flex-wrap gap-x-3">
        <span>
          <span className="mr-1 inline-block size-2 rounded-full bg-amber-500" />
          Measured
        </span>
        <span>
          <span className="mr-1 inline-block h-0.5 w-3 bg-sky-600 align-middle dark:bg-sky-400" />
          Model, that day: {was}
        </span>
      </p>
    </div>
  )
}
