"use client"

import { RxCross2 } from "react-icons/rx"

import { formatLatLng } from "@/lib/ocean/grid"

import type { Pin } from "./pins"

/** The pinned points as removable chips, plus a hint when there are none. */
export default function PinList({
  pins,
  onRemove,
}: {
  pins: Pin[]
  onRemove: (id: number) => void
}) {
  if (pins.length === 0) {
    return (
      <p className="text-sm text-[#666666] dark:text-[#9c9c9c]">
        Click (or tap) the water to pin up to three points and compare them.
        Drag a pin to move it.
      </p>
    )
  }
  return (
    <ul className="not-prose flex flex-wrap gap-2">
      {pins.map((p) => (
        <li
          key={p.id}
          className="inline-flex items-center gap-1.5 rounded-full border border-black/15 py-0.5 pr-1 pl-1 text-xs dark:border-white/20"
        >
          <span
            className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold text-white"
            style={{ background: `var(--pin-${p.slot})` }}
          >
            {p.slot + 1}
          </span>
          <span className="tabular-nums">{formatLatLng(p.lat, p.lng)}</span>
          <button
            type="button"
            onClick={() => onRemove(p.id)}
            className="cursor-pointer rounded-full p-0.5 hover:bg-black/10 dark:hover:bg-white/15"
            aria-label={`Remove pin ${p.slot + 1}`}
          >
            <RxCross2 />
          </button>
        </li>
      ))}
    </ul>
  )
}
