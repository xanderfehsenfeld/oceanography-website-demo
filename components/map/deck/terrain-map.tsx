"use client"

import { useState } from "react"
import { LuPause, LuPlay } from "react-icons/lu"

import { useReducedMotion } from "@/app/interactive/ocean/_shared/useReducedMotion"

import DeckMap from "./deck-map"

/**
 * The bare map, land and sea floor, for the article about it. The camera
 * circles over it until the reader takes hold of it.
 */
export default function TerrainMap({
  heightClassName,
}: {
  heightClassName: string
}) {
  const reducedMotion = useReducedMotion()
  const [isOrbiting, setIsOrbiting] = useState(!reducedMotion)
  return (
    <DeckMap
      // Between the Olympic Mountains and the Cascades, over Admiralty Inlet
      initialLat={48.0}
      initialLong={-122.85}
      zoom={9.2}
      initialPitch={58}
      showScale={false}
      fullscreenScale={false}
      compactAttribution
      heightClassName={heightClassName}
      isInArticle
      isOrbiting={isOrbiting}
      onOrbitEnd={() => setIsOrbiting(false)}
      switches={[
        {
          label: "Circle over the map",
          title: isOrbiting ? "Stop the camera" : "Circle over the map",
          icon: isOrbiting ? <LuPause /> : <LuPlay />,
          isOn: isOrbiting,
          onToggle: () => setIsOrbiting(!isOrbiting),
        },
      ]}
    />
  )
}
