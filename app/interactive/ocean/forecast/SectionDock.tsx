"use client"

import type { ReactNode } from "react"
import { FaTimes } from "react-icons/fa"

import type { ColorScale } from "@/lib/ocean/colormap"
import { SECTION_LAYERS, type DrawnSection } from "@/lib/ocean/draw-section"
import type { Held } from "@/lib/ocean/held"
import { shownUnit } from "@/lib/units"
import SectionPlot, {
  type SectionHover,
} from "@/components/charts/section-plot"
import { useUnitSystem } from "@/components/settings/unit-system"

import PanelButton from "../_shared/PanelButton"
import TimeDock from "../_shared/TimeDock"
import { formatValue, type ForecastVariable } from "./variables"

/** Deeper sections get a square-root axis, so that the surface has room */
const STRETCH_BELOW_M = 400
const PLOT_HEIGHT = 210

/** What to do next, where the timeline is, until the line has both its ends */
export function SectionPrompt({ hasFirst }: { hasFirst: boolean }) {
  return (
    <p className="py-1.5 text-sm" role="status" data-testid="section-prompt">
      {hasFirst
        ? "Now click where the cross-section ends."
        : "Click on the water where the cross-section starts."}
    </p>
  )
}

/**
 * The dock of the forecast's map while it shows a cross-section: the section
 * as a chart where the timeline is otherwise, and the hour on a slider under
 * the time.
 */
export default function SectionDock({
  label,
  status,
  playing,
  onTogglePlay,
  onStep,
  hour,
  lastHour,
  nowHour,
  onHour,
  hourText,
  ends,
  section: heldSection,
  slice,
  failed,
  isDry,
  scale,
  variable,
  hover,
  onHover,
  onNew,
  onClose,
}: {
  label: ReactNode
  status: ReactNode
  playing: boolean
  onTogglePlay: () => void
  onStep: (direction: -1 | 1) => void
  hour: number
  lastHour: number
  /** null when the forecast does not reach the present */
  nowHour: number | null
  onHour: (hour: number) => void
  hourText: string
  /** What the ends of the line are called, if they have names */
  ends?: [string, string]
  section: Held<DrawnSection> | null
  slice: {
    values: Float32Array
    valuesNext: Float32Array
    blend: number
  } | null
  /** Something it is made of could not be loaded */
  failed: boolean
  /** The line crosses none of the model's water */
  isDry: boolean
  scale: ColorScale
  variable: ForecastVariable
  hover: SectionHover | null
  onHover: (hover: SectionHover | null) => void
  /** Without it there is no button for another line */
  onNew?: () => void
  onClose: () => void
}) {
  const system = useUnitSystem()
  const metres = shownUnit("m", system)
  const km = shownUnit("km", system)
  const section = heldSection?.array ?? null
  const length = section ? section.km[section.km.length - 1] : 0

  let readout: ReactNode = null
  if (section && slice && hover && hover.station < section.km.length) {
    const { station, layer } = hover
    const i = station * SECTION_LAYERS + (layer ?? 0)
    const value =
      slice.values[i] + (slice.valuesNext[i] - slice.values[i]) * slice.blend
    const floor = section.seabed[station]
    readout = (
      <>
        {layer !== null && floor > 0 && (
          <>
            <strong>{formatValue(variable, value, system)}</strong>
            <br />
            {metres.text(section.depths[i], 0)} deep
            <br />
          </>
        )}
        <span className="opacity-75">
          {floor > 0 ? `Sea floor at ${metres.text(floor, 0)}` : "Land"} ·{" "}
          {km.text(section.km[station], 1)} from A
        </span>
      </>
    )
  }

  return (
    <TimeDock
      label={label}
      status={
        <>
          {status}
          <input
            type="range"
            min={0}
            max={lastHour}
            step={1}
            value={Math.round(hour)}
            onChange={(e) => onHour(Number(e.target.value))}
            aria-label="Hour of the forecast"
            aria-valuetext={hourText}
            list={nowHour === null ? undefined : "section-now"}
            className="mt-1 block w-full accent-current"
          />
          {nowHour !== null && (
            <datalist id="section-now">
              <option value={Math.round(nowHour)} label="Now" />
            </datalist>
          )}
        </>
      }
      playing={playing}
      onTogglePlay={onTogglePlay}
      onStep={onStep}
      unit="hour"
      extra={
        <div className="flex flex-col gap-1 max-sm:flex-row">
          <PanelButton onClick={onClose} data-testid="section-close">
            <FaTimes aria-hidden /> Close
          </PanelButton>
          {onNew && <PanelButton onClick={onNew}>New line</PanelButton>}
        </div>
      }
    >
      {failed && !slice ? (
        <p className="py-6 text-center text-sm" role="alert">
          Couldn&rsquo;t load the cross-section.
        </p>
      ) : isDry ? (
        <p className="py-6 text-center text-sm" role="status">
          This line crosses no water of the model. Drag an end of it
          {onNew ? ", or draw a new one" : ""}.
        </p>
      ) : (
        <SectionPlot
          km={section?.km ?? []}
          seabed={section?.seabed ?? []}
          depths={section?.depths}
          layers={SECTION_LAYERS}
          values={slice?.values ?? null}
          valuesNext={slice?.valuesNext}
          blend={slice?.blend}
          scale={scale}
          places={
            section
              ? [
                  { name: ends ? `A: ${ends[0]}` : "A", km: 0 },
                  { name: ends ? `B: ${ends[1]}` : "B", km: length },
                ]
              : []
          }
          stretch={
            !!section && section.seabed[section.deepest] > STRETCH_BELOW_M
          }
          hover={hover}
          onHover={onHover}
          readout={readout}
          height={PLOT_HEIGHT}
          label={`${variable.label} in the water along the line, ${km.text(length, 0)} long`}
        />
      )}
    </TimeDock>
  )
}
