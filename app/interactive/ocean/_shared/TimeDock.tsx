"use client"

import type { ReactNode } from "react"
import { FaChevronLeft, FaChevronRight, FaPause, FaPlay } from "react-icons/fa"

import { MapPanel } from "@/components/map/map-panel"

import PanelButton from "./PanelButton"

/**
 * The time controls docked to the bottom of an explorer's map: one row,
 * so the map keeps the space. Step back, play or pause, step forward, the
 * time shown, and the strip to drag through time. Anything else a page has
 * (what to show, how to colour it) belongs in the legend card at the top
 * of the map or in the panel below the map, not here.
 */
export default function TimeDock({
  label,
  status,
  playing,
  onTogglePlay,
  onStep,
  unit,
  children,
  extra,
}: {
  /** The time on the map, e.g. "August 2021" */
  label: ReactNode
  /** A short note under the label, e.g. "Loading…" */
  status?: ReactNode
  playing: boolean
  onTogglePlay: () => void
  /** Step one unit back (-1) or forward (1) */
  onStep: (direction: -1 | 1) => void
  /** What a step is, for the buttons' names: "month", "year", "day" */
  unit: string
  /** The strip (or slider) that fills the rest of the row */
  children: ReactNode
  /** At most one small control after the strip */
  extra?: ReactNode
}) {
  return (
    <MapPanel
      className="flex items-center gap-x-3 gap-y-1 px-2.5 py-1.5 max-sm:flex-wrap"
      // The map under the panel must not read this as hovering the water
      onPointerMove={(e) => e.stopPropagation()}
      data-testid="time-dock"
    >
      <div className="flex shrink-0 items-center gap-1">
        <PanelButton
          aria-label={`Previous ${unit}`}
          onClick={() => onStep(-1)}
        >
          <FaChevronLeft />
        </PanelButton>
        <PanelButton
          aria-label={playing ? "Pause" : `Play through the ${unit}s`}
          aria-pressed={playing}
          data-testid="play-button"
          onClick={onTogglePlay}
          className="h-8 min-w-9"
        >
          {playing ? <FaPause /> : <FaPlay />}
        </PanelButton>
        <PanelButton aria-label={`Next ${unit}`} onClick={() => onStep(1)}>
          <FaChevronRight />
        </PanelButton>
      </div>
      <div className="w-[7.5rem] shrink-0 leading-tight">
        <strong className="block text-sm" data-testid="time-label">
          {label}
        </strong>
        {status && <span className="block text-[11px] opacity-80">{status}</span>}
      </div>
      <div className="min-w-0 flex-1 max-sm:basis-full">{children}</div>
      {extra && <div className="shrink-0">{extra}</div>}
    </MapPanel>
  )
}
