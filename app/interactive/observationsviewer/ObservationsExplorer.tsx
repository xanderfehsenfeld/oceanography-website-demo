"use client"

import { ReactNode, useCallback, useMemo, useState } from "react"
import { useTheme } from "next-themes"

import { formatLatLng } from "@/lib/ocean/grid"
import {
  mapCamera,
  oneOf,
  text,
  useUrlState,
  type UrlParam,
} from "@/lib/url-state"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import CastChart, {
  type ChartCast,
  type ChartGroup,
} from "@/components/charts/cast-chart"
import TimelineStrip from "@/components/charts/timeline-strip"
import ClientCastsMap from "@/components/map/client-casts-map"
import { ClientMapViewLoadingSkeleton } from "@/components/map/client-map-view"

import ExplorerLayout, {
  EXPLORER_MAP_HEIGHT,
} from "../ocean/_shared/ExplorerLayout"
import MapLegend from "../ocean/_shared/MapLegend"
import PanelButton from "../ocean/_shared/PanelButton"
import { PIN_COLOR_VARS } from "../ocean/_shared/pins"
import TimeDock from "../ocean/_shared/TimeDock"
import { useMonthClock } from "../ocean/_shared/useMonthClock"
import { monthLabel, signed } from "../ocean/_shared/useOcean"
import { useReducedMotion } from "../ocean/_shared/useReducedMotion"
import { monthIndex, monthKey } from "../ocean/hypoxia/months"
import {
  agreement,
  boxOf,
  castsPerMonth,
  FIELDS,
  inBox,
  MONTH_COUNT,
  sourceName,
  START_YEAR,
  toCsv,
  type Agreement,
  type Area,
  type Cast,
  type FieldKey,
  type Profile,
} from "./observations"
import { useObservations } from "./useObservations"

const DEPTHS = ["50", "200", "all"] as const
/** What the charts are of: values against depth, or model against measured */
const VIEWS = ["depth", "model"] as const

// Central Puget Sound: measured nearly every month of the record
const DEFAULT_AREA: Area = [-122.8, 47, -122.1, 48.2]

/** "west,south,east,north", or "all" for the whole map */
const areaParam: UrlParam<Area> = {
  key: "a",
  fallback: DEFAULT_AREA,
  parse: (raw) => {
    if (raw === "all") return []
    const [w, s, e, n, ...rest] = raw.split(",").map(Number)
    return w < e && s < n && rest.length === 0 ? [w, s, e, n] : undefined
  },
  format: (area) =>
    area.length ? area.map((v) => +v.toFixed(3)).join(",") : "all",
}

const URL_STATE = {
  month: text("t", /^\d{4}-\d{2}$/),
  area: areaParam,
  depth: oneOf("d", DEPTHS, "200"),
  view: oneOf("v", VIEWS, "depth"),
  /** lat, lng, zoom */
  camera: mapCamera("c"),
}

// 2017 has casts from the most sources
const DEFAULT_MONTH = 12 * (2017 - START_YEAR)
// The coast and the Salish Sea
const DEFAULT_CAMERA = [47.9, -124.4, 7]
/** Playback: how long each month is shown */
const MONTH_MS = 900

const TIMES = Array.from({ length: MONTH_COUNT }, (_, i) =>
  Date.UTC(START_YEAR, i, 15)
)
const NO_CASTS: Cast[] = []

const castDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
})
const castCount = (n: number) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? "cast" : "casts"}`

/** The dots' colours: grey for context, then the pins' blue and orange */
const DOT_COLORS = {
  light: {
    others: [120, 130, 140, 170],
    area: [37, 125, 224, 255],
    month: [244, 114, 48, 255],
  },
  dark: {
    others: [150, 158, 168, 150],
    area: [51, 140, 237, 255],
    month: [231, 102, 36, 255],
  },
} satisfies Record<string, Record<string, [number, number, number, number]>>

export default function ObservationsExplorer({
  children,
}: {
  children: ReactNode
}) {
  const { resolvedTheme } = useTheme()
  const theme = resolvedTheme === "dark" ? "dark" : "light"
  const { values: url, set, record, ready } = useUrlState(URL_STATE)
  const reducedMotion = useReducedMotion()

  // ---------------------------------------------------------------- time

  const month = monthIndex(url.month, START_YEAR, MONTH_COUNT) ?? DEFAULT_MONTH
  // The data of the month being shown decides whether playback may start,
  // so the first year is loaded before there is a clock
  const [canPlay, setCanPlay] = useState(false)
  const onMonth = useCallback(
    (m: number) => set({ month: monthKey(START_YEAR, m) }),
    [set]
  )
  const { playing, shownMonth, goTo, toggle } = useMonthClock({
    month,
    monthCount: MONTH_COUNT,
    monthMs: MONTH_MS,
    onChange: onMonth,
    // On arrival the months play, unless the link names one
    autoplay: ready && !url.month && !reducedMotion && canPlay,
  })
  const yearIndex = Math.floor(shownMonth / 12)
  const year = START_YEAR + yearIndex

  const { casts, castsError, bottles, bottlesError } = useObservations(year)
  if (casts && bottles && !canPlay) setCanPlay(true)

  // --------------------------------------------------------------- casts

  const [drawing, setDrawing] = useState(false)
  const { area } = url
  const box = useMemo(() => boxOf(area), [area])

  /** Casts in the area by month, over the whole record: the time strip */
  const perMonth = useMemo(
    () => casts && castsPerMonth(casts.filter((c) => inBox(box, c))),
    [casts, box]
  )
  const yearCasts = useMemo(
    () =>
      casts?.filter((c) => Math.floor(c.month / 12) === yearIndex) ?? NO_CASTS,
    [casts, yearIndex]
  )
  const [others, inArea] = useMemo(
    () => [
      yearCasts.filter((c) => !inBox(box, c)),
      yearCasts.filter((c) => inBox(box, c)),
    ],
    [yearCasts, box]
  )
  const inMonth = useMemo(
    () => inArea.filter((c) => c.month === shownMonth),
    [inArea, shownMonth]
  )

  const dots = useMemo(() => {
    const colors = DOT_COLORS[theme]
    return [
      { id: "others", casts: others, color: colors.others, radius: 3 },
      { id: "area", casts: inArea, color: colors.area, radius: 4 },
      { id: "month", casts: inMonth, color: colors.month, radius: 6 },
    ]
  }, [others, inArea, inMonth, theme])

  // One cast is shown everywhere at once: ringed on the map and drawn
  // over the others in the charts. The pointer's, or else the one clicked.
  const [hovered, setHovered] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const castsById = useMemo(
    () => new Map(yearCasts.map((c) => [c.id, c])),
    [yearCasts]
  )
  const highlight =
    castsById.get(hovered ?? "") ?? castsById.get(selected ?? "") ?? null

  const select = useCallback(
    (id: string | null) => {
      setSelected(id)
      const cast = id && castsById.get(id)
      if (cast) goTo(cast.month)
    },
    [castsById, goTo]
  )

  // -------------------------------------------------------------- charts

  const deepest = useMemo(
    () =>
      inArea.reduce(
        (max, c) => Math.max(max, bottles?.get(c.id)?.maxDepth ?? 0),
        0
      ),
    [inArea, bottles]
  )
  const maxDepth =
    url.depth === "all"
      ? Math.max(10, Math.ceil(deepest / 10) * 10)
      : +url.depth

  const byModel = url.view === "model"
  // A group for each colour on the map. Kept apart by what they depend on:
  // while the months play, only the month's own marks are made again.
  const toChart = useCallback(
    (casts: Cast[], key: FieldKey) =>
      casts.flatMap((c) => {
        const profile = bottles?.get(c.id)?.profiles[key]
        if (!profile) return []
        const points = byModel
          ? modelPoints(c.id, profile)
          : depthPoints(c.id, profile)
        return points ? [points] : []
      }),
    [bottles, byModel]
  )
  const contextGroups = useMemo(
    () =>
      FIELDS.map(({ key }): ChartGroup[] => [
        {
          id: "others",
          color: "var(--area-line)",
          casts: toChart(others, key),
          lineWidth: byModel ? 0 : 0.5,
          opacity: 0.3,
          dot: byModel ? 2 : 0,
        },
        {
          id: "area",
          color: "var(--pin-0)",
          casts: toChart(inArea, key),
          lineWidth: byModel ? 0 : 1,
          opacity: 0.6,
          dot: byModel ? 3 : 0,
          interactive: true,
        },
      ]),
    [others, inArea, toChart, byModel]
  )
  const groups = useMemo(
    () =>
      FIELDS.map(({ key }, i): ChartGroup[] => [
        ...contextGroups[i],
        {
          id: "month",
          color: "var(--pin-1)",
          casts: toChart(inMonth, key),
          lineWidth: byModel ? 0 : 1.25,
          opacity: 0.9,
          dot: byModel ? 4.5 : 3.5,
        },
      ]),
    [contextGroups, inMonth, toChart, byModel]
  )

  const profilesOf = useCallback(
    (casts: Cast[], key: FieldKey) =>
      casts.flatMap((c) => bottles?.get(c.id)?.profiles[key] ?? []),
    [bottles]
  )
  const yearAgreement = useMemo(
    () => FIELDS.map(({ key }) => agreement(profilesOf(inArea, key))),
    [inArea, profilesOf]
  )
  const monthAgreement = useMemo(
    () => FIELDS.map(({ key }) => agreement(profilesOf(inMonth, key))),
    [inMonth, profilesOf]
  )
  const highlightProfiles = highlight && bottles?.get(highlight.id)?.profiles

  const describe = useCallback(
    (id: string) => {
      const cast = castsById.get(id)
      const source = bottles?.get(id)?.source
      if (!cast) return null
      return (
        <>
          {castDate.format(cast.time)}
          {cast.station && <>, station {cast.station}</>}
          {source && (
            <>
              <br />
              {sourceName(source)}
            </>
          )}
        </>
      )
    },
    [castsById, bottles]
  )

  const downloadCsv = () => {
    if (!bottles) return
    const href = URL.createObjectURL(
      new Blob([toCsv(inArea, bottles)], { type: "text/csv" })
    )
    const a = document.createElement("a")
    a.href = href
    a.download = `observations-${year}.csv`
    a.click()
    URL.revokeObjectURL(href)
  }

  // ------------------------------------------------------------ on the map

  const legend = useMemo(
    () => (
      <MapLegend title={`Bottle casts in ${year}`}>
        <ul className="space-y-0.5 text-[11px]" data-testid="cast-key">
          <LegendRow color="var(--pin-1)" size={12}>
            {box ? "In the area" : "On the map"} in{" "}
            {monthLabel(START_YEAR, shownMonth).split(" ")[0]}
          </LegendRow>
          <LegendRow color="var(--pin-0)" size={8}>
            {box ? "In the area" : "On the map"}, other months
          </LegendRow>
          {box && (
            <LegendRow color="var(--area-line)" size={6}>
              Outside the area
            </LegendRow>
          )}
        </ul>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <PanelButton
            aria-pressed={drawing}
            onClick={() => setDrawing((d) => !d)}
          >
            {drawing ? "Cancel" : "Draw an area"}
          </PanelButton>
          {box && !drawing && (
            <PanelButton onClick={() => set({ area: [] })}>
              Whole map
            </PanelButton>
          )}
        </div>
        {drawing && (
          <p className="mt-1 text-[11px]" role="status">
            Drag a rectangle on the map.
          </p>
        )}
      </MapLegend>
    ),
    [year, box, shownMonth, drawing, set]
  )

  const loading = !casts || !bottles
  const failed = Boolean(castsError || bottlesError)
  const controls = useMemo(
    () => (
      <TimeDock
        label={
          <Skeleton loading={!ready}>
            {monthLabel(START_YEAR, shownMonth)}
          </Skeleton>
        }
        status={
          failed
            ? "Not available"
            : loading
              ? "Loading…"
              : `${castCount(inMonth.length)}${box ? " in the area" : ""}`
        }
        playing={playing}
        onTogglePlay={toggle}
        onStep={(d) => goTo(shownMonth + d)}
        unit="month"
      >
        <TimelineStrip
          times={TIMES}
          values={perMonth}
          selectedIndex={shownMonth}
          onSelectIndex={goTo}
          label={`Month, with the number of casts ${box ? "in the area" : "on the map"}`}
          formatValue={castCount}
          formatTime={(t) => {
            const d = new Date(t)
            return monthLabel(d.getUTCFullYear(), d.getUTCMonth())
          }}
        />
      </TimeDock>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- toggle changes only with what is listed
    [ready, shownMonth, failed, loading, inMonth, box, playing, goTo, perMonth]
  )

  const readout = highlight && (
    <>
      {describe(highlight.id)}
      <br />
      <span className="opacity-75">
        {formatLatLng(highlight.lat, highlight.lng)}
      </span>
      {bottles && !bottles.has(highlight.id) && (
        <>
          <br />
          No bottle values for this cast
        </>
      )}
    </>
  )

  // --------------------------------------------------------- beside the map

  const highlightId = highlight?.id ?? null
  const depthRange = useMemo(() => [maxDepth, 0] as const, [maxDepth])
  const noModel = useMemo(
    () => yearAgreement.every((a) => !a) && inArea.length > 0,
    [yearAgreement, inArea]
  )
  const panel = useMemo(
    () => (
      <section className="not-prose" aria-label="Profiles">
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h3 className="mr-auto text-lg font-semibold">
            {byModel ? "Model against measured" : "Measured against depth"}
          </h3>
          <ToggleGroup
            value={url.view}
            aria-label="What the charts show"
            onValueChange={(v) => set({ view: v as (typeof VIEWS)[number] })}
          >
            <ToggleGroupItem value="depth">By depth</ToggleGroupItem>
            <ToggleGroupItem value="model">Compare with model</ToggleGroupItem>
          </ToggleGroup>
          {!byModel && (
            <span className="flex items-center gap-1.5 text-xs">
              <span id="depth-label">Down to</span>
              <ToggleGroup
                value={url.depth}
                aria-labelledby="depth-label"
                onValueChange={(v) =>
                  set({ depth: v as (typeof DEPTHS)[number] })
                }
              >
                <ToggleGroupItem value="50">50 m</ToggleGroupItem>
                <ToggleGroupItem value="200">200 m</ToggleGroupItem>
                <ToggleGroupItem value="all">Deepest</ToggleGroupItem>
              </ToggleGroup>
            </span>
          )}
        </div>
        <p className="mb-2 text-xs text-muted-foreground">
          {byModel
            ? "One dot per bottle: the measured value across, and the model\u2019s value for the same place, depth and time up. On the line they agree; above it the model is too high."
            : "One line per cast. Point at one to see the model\u2019s values for it, dashed."}
        </p>
        <div className="grid grid-cols-2 gap-x-3 gap-y-4 xl:grid-cols-3">
          {FIELDS.map((field, i) => (
            <CastChart
              key={field.key}
              title={field.label}
              units={field.units}
              {...(byModel
                ? {
                    xRange: MODEL_RANGES[i],
                    yRange: MODEL_RANGES[i],
                    yLabel: "the model\u2019s value",
                    equalLine: true,
                    formatPoint: FORMATS[i].model,
                    footer: (
                      <AgreementTable
                        rows={[
                          {
                            label: MONTH_NAMES[shownMonth % 12],
                            color: "var(--pin-1)",
                            of: monthAgreement[i],
                          },
                          {
                            label: `All ${year}`,
                            color: "var(--pin-0)",
                            of: yearAgreement[i],
                          },
                        ]}
                      />
                    ),
                  }
                : {
                    xRange: field.range,
                    yRange: depthRange,
                    yUnit: " m",
                    yLabel: `depth down to ${maxDepth} m`,
                    formatPoint: (cast, at) =>
                      FORMATS[i].depth(
                        cast,
                        at,
                        highlightProfiles?.[field.key]?.model?.[at]
                      ),
                    compareWith: modelLine(
                      highlightId,
                      highlightProfiles?.[field.key]
                    ),
                  })}
              groups={groups[i]}
              highlight={highlightId}
              highlightColor="var(--foreground)"
              onHover={setHovered}
              onSelect={select}
              describe={describe}
              emptyNote={
                failed
                  ? "Not available"
                  : loading
                    ? "Loading…"
                    : noModel && byModel
                      ? "No model values"
                      : "None here this year"
              }
            />
          ))}
        </div>
        <p className="mt-2 flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground">
          <span>
            {inArea.length.toLocaleString("en-US")} of the{" "}
            {castCount(yearCasts.length)} in {year}, coloured as on the map.
          </span>
          <button
            type="button"
            disabled={loading || inArea.length === 0}
            onClick={downloadCsv}
            className="cursor-pointer underline decoration-dotted hover:text-foreground disabled:cursor-default disabled:opacity-50"
          >
            Download {year} as CSV
          </button>
        </p>
      </section>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- downloadCsv changes only with what is listed
    [
      url.depth,
      url.view,
      byModel,
      set,
      maxDepth,
      depthRange,
      groups,
      highlightId,
      highlightProfiles,
      monthAgreement,
      yearAgreement,
      noModel,
      shownMonth,
      select,
      describe,
      failed,
      loading,
      inArea,
      yearCasts,
      year,
      bottles,
    ]
  )

  const camera = url.camera ?? DEFAULT_CAMERA

  return (
    <>
      {failed && (
        <p
          role="alert"
          data-testid="data-missing"
          className="not-prose mb-2 rounded border border-amber-600/50 bg-amber-50 px-3 py-2 text-sm text-[#4a3b12] dark:border-amber-400/40 dark:bg-amber-950/40 dark:text-amber-100"
        >
          {castsError
            ? "The list of casts could not be loaded, so the map shows none."
            : `The bottle data for ${year} could not be loaded. Other years may still work.`}
        </p>
      )}
      <ExplorerLayout
        className={PIN_COLOR_VARS}
        panel={panel}
        map={
          // The camera in the link is only read when the map is created
          ready ? (
            <ClientCastsMap
              initialLat={camera[0]}
              initialLong={camera[1]}
              zoom={camera[2]}
              heightClassName={EXPLORER_MAP_HEIGHT}
              groups={dots}
              highlight={highlight}
              onHover={setHovered}
              onSelect={select}
              area={box}
              drawing={drawing}
              onDrawn={(drawn) => {
                setDrawing(false)
                if (drawn)
                  set({
                    area: [drawn.west, drawn.south, drawn.east, drawn.north],
                  })
              }}
              onCameraChange={({ lat, lng, zoom }) => {
                const moved = [lat, lng, zoom].some(
                  (v, i) => Math.abs(v - DEFAULT_CAMERA[i]) > 1e-3
                )
                record({ camera: moved ? [lat, lng, zoom] : null })
              }}
              readout={readout}
              legend={legend}
              controls={controls}
            />
          ) : (
            <ClientMapViewLoadingSkeleton />
          )
        }
      >
        {children}
      </ExplorerLayout>
    </>
  )
}

/** A cast's points for the charts against depth */
const depthPoints = (id: string, { depth, value }: Profile): ChartCast => ({
  id,
  x: value,
  y: depth,
})

/** A cast's points for the charts of model against measured */
const modelPoints = (id: string, { value, model }: Profile) =>
  model ? { id, x: value, y: model } : null

/** The model's values down the highlighted cast */
const modelLine = (id: string | null, profile: Profile | undefined) =>
  id && profile?.model ? { id, x: profile.model, y: profile.depth } : null

const MONTH_NAMES = Array.from({ length: 12 }, (_, m) =>
  new Date(Date.UTC(2000, m, 1)).toLocaleDateString("en-US", {
    month: "short",
    timeZone: "UTC",
  })
)

/** The same on both axes, so that the line of agreement is a diagonal */
const MODEL_RANGES = FIELDS.map((field): [number, number] => [
  "modelMin" in field ? field.modelMin : field.range[0],
  field.range[1],
])

/** Made once, so that the charts' props stay the same between renders */
const FORMATS = FIELDS.map(({ units, digits }) => ({
  depth: ({ x, y }: ChartCast, i: number, model?: number) => (
    <>
      <strong className="tabular-nums">
        {x[i].toFixed(digits)} {units}
      </strong>{" "}
      at {y[i].toFixed(y[i] < 10 ? 1 : 0)} m
      {model !== undefined && model === model && (
        <>
          <br />
          {model.toFixed(digits)} {units} in the model
        </>
      )}
    </>
  ),
  model: ({ x, y }: ChartCast, i: number) => (
    <span className="tabular-nums">
      <strong>
        {x[i].toFixed(digits)} {units}
      </strong>{" "}
      measured
      <br />
      <strong>
        {y[i].toFixed(digits)} {units}
      </strong>{" "}
      in the model ({signed(y[i] - x[i], digits)})
    </span>
  ),
}))

/** How far the model is off, for the month and the year on the map */
function AgreementTable({
  rows,
}: {
  rows: { label: string; color: string; of: Agreement | null }[]
}) {
  const places = (of: Agreement) => (of.rms < 10 ? 2 : 1)
  return (
    <table
      className="mt-1 w-full text-[10px] leading-tight tabular-nums"
      data-testid="agreement"
    >
      <thead className="text-muted-foreground">
        <tr>
          <th />
          <th
            scope="col"
            className="pl-1 text-right font-normal"
            title="Mean of model minus measured"
          >
            Bias
          </th>
          <th
            scope="col"
            className="pl-1 text-right font-normal"
            title="Root mean square of model minus measured: the typical size of a miss"
          >
            RMS
          </th>
          <th scope="col" className="pl-1 text-right font-normal">
            Bottles
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ label, color, of }) => (
          <tr key={label}>
            <th scope="row" className="text-left font-normal whitespace-nowrap">
              <span
                aria-hidden
                className="mr-1 inline-block size-2 rounded-full"
                style={{ background: color }}
              />
              {label}
            </th>
            <td className="pl-1 text-right">
              {of ? signed(of.bias, places(of)) : "–"}
            </td>
            <td className="pl-1 text-right">
              {of ? of.rms.toFixed(places(of)) : "–"}
            </td>
            <td className="pl-1 text-right">
              {of ? of.count.toLocaleString("en-US") : 0}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function LegendRow({
  color,
  size,
  children,
}: {
  color: string
  size: number
  children: ReactNode
}) {
  return (
    <li className="flex items-center gap-1.5">
      <span aria-hidden className="flex w-3 shrink-0 justify-center">
        <span
          className="rounded-full"
          style={{ width: size, height: size, background: color }}
        />
      </span>
      {children}
    </li>
  )
}
