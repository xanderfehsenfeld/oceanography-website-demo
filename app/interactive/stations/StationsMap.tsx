"use client"

import { useState } from "react"
import { useSearchParams } from "next/navigation"
import { PickingInfo } from "@deck.gl/core"
import { ScatterplotLayer } from "@deck.gl/layers"
import { RxCross2 } from "react-icons/rx"

import { MapPanel } from "@/components/map/map-panel"

import { Tooltip } from "@/components/ui/tooltip"
import DeckMap from "@/components/map/deck/deck-map"

import stations from "./stations"

const imagePathPrefix =
  "https://faculty.washington.edu/pmacc/LO/Figs_validation/ctd/"

type Station = (typeof stations)[number]

function StationsMap() {
  const [hovered, setHovered] = useState<{
    station: Station
    x: number
    y: number
  } | null>(null)
  // A search result for a station links here with ?station=ADM001. That
  // station is open until the visitor picks another or closes it; a new
  // link starts over.
  const linked = useSearchParams().get("station")
  const [picked, setPicked] = useState<{
    station: Station | null
    whileLinked: string | null
  } | null>(null)
  const open =
    picked && picked.whileLinked === linked
      ? picked.station
      : (stations.find((station) => station.sta === linked) ?? null)
  const setOpen = (station: Station | null) =>
    setPicked({ station, whileLinked: linked })

  // The terrain is pickable too, so only react to the stations layer
  const stationAt = (info: PickingInfo<Station>) =>
    info.layer?.id === "stations" ? info.object : undefined

  const onHover = (info: PickingInfo<Station>) => {
    const station = stationAt(info)
    setHovered(station ? { station, x: info.x, y: info.y } : null)
  }

  const onClick = (info: PickingInfo<Station>) => {
    const station = stationAt(info)
    if (station) setOpen(station)
  }

  return (
    <DeckMap
      initialLat={48}
      initialLong={-122.9}
      zoom={8.7}
      onHover={onHover}
      onClick={onClick}
      hoverTarget={hovered ? "clickable" : "none"}
      layers={() => [
        new ScatterplotLayer<Station>({
          id: "stations",
          data: stations,
          getPosition: (d) => [d.lng, d.lat],
          getRadius: 5,
          radiusUnits: "pixels",
          getFillColor: [255, 0, 51, 128], // #f03 @ 0.5
          stroked: true,
          getLineColor: [255, 0, 0, 255],
          getLineWidth: 3,
          lineWidthUnits: "pixels",
          pickable: true,
        }),
      ]}
      overlay={
        <>
          {hovered && hovered.station !== open && (
            <Tooltip x={hovered.x} y={hovered.y}>
              <p>
                {hovered.station.longname}
              </p>
            </Tooltip>
          )}
          {open && (
            <MapPanel className="absolute top-2.5 right-2.5 z-30 max-h-[70%] w-[275px] overflow-auto rounded-md p-3 shadow-lg sm:w-md">
              <div className="mb-2 flex items-start justify-between gap-2">
                <h3 className="font-semibold">{open.longname}</h3>
                <button
                  aria-label="Close"
                  className="cursor-pointer rounded p-1 hover:bg-map-panel-hover focus-visible:ring-2 focus-visible:ring-map-panel-ring focus-visible:outline-none"
                  onClick={() => setOpen(null)}
                >
                  <RxCross2 />
                </button>
              </div>
              <img
                src={`${imagePathPrefix}${open.sta}.png`}
                alt={open.longname}
                width="100%"
              />
            </MapPanel>
          )}
        </>
      }
    />
  )
}

export default StationsMap
