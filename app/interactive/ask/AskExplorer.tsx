"use client"

import { useState, type ReactNode } from "react"
import dynamic from "next/dynamic"
import { LuDroplets } from "react-icons/lu"
import { RxCross2 } from "react-icons/rx"
import useSWR from "swr"

import { Button } from "@/components/ui/button"
import { MapPanel } from "@/components/map/map-panel"
import ExplorerLayout from "@/app/interactive/ocean/_shared/ExplorerLayout"

import { AskAnswers, AskDock, AskProvider, useHasConversation } from "./AskChat"
import { fetchPlumes, fetchWaters, type Water } from "./waters"

const WaterMap = dynamic(() => import("./WaterMap"), { ssr: false })

interface Pick {
  water: Water
  lng: number
  lat: number
}

/** Ask anything about the data; a water picked on the map is "here" */
export default function AskExplorer({ children }: { children: ReactNode }) {
  const [pick, setPick] = useState<Pick | null>(null)
  // Names repeat, so the assistant is told where it is too
  const context = pick
    ? `The reader picked ${pick.water.name} on the map, at latitude ${pick.lat.toFixed(3)}, longitude ${pick.lng.toFixed(3)}.`
    : ""
  return (
    <AskProvider context={context}>
      <AskMap
        water={pick?.water ?? null}
        onPick={(water, at) => setPick({ water, ...at })}
        onClear={() => setPick(null)}
      >
        {children}
      </AskMap>
    </AskProvider>
  )
}

/** Inside the provider: the map knows whether there are answers to show */
function AskMap({
  water,
  onPick,
  onClear,
  children,
}: {
  water: Water | null
  onPick: (water: Water, at: { lng: number; lat: number }) => void
  onClear: () => void
  children: ReactNode
}) {
  const waters = useSWR("ocean-waters", fetchWaters, {
    revalidateOnFocus: false,
  })
  const plumes = useSWR("ask-plumes", fetchPlumes, { revalidateOnFocus: false })
  const [showPlumes, setShowPlumes] = useState(true)
  const hasConversation = useHasConversation()
  // On a phone the answers are under the map, not to cover it. On a map that
  // fills the window, a panel of rank 1 is always on it
  const [home, setHome] = useState<HTMLElement | null>(null)
  return (
    <ExplorerLayout
      about={{
        title: "Ask the Data",
        summary:
          "Ask anything about the sea from Oregon to Vancouver Island: where the water goes, river plumes, tides, temperature, oxygen, now or since 2013.",
      }}
      panel={<div ref={setHome} className="space-y-6" />}
      map={
        <WaterMap
          waters={waters.data ?? null}
          plumes={(showPlumes && plumes.data) || []}
          picked={water}
          onPick={onPick}
          switches={
            plumes.data?.length
              ? [
                  {
                    label: "River plumes",
                    title: showPlumes
                      ? "Hide the river plumes"
                      : "Show the river plumes",
                    // In the patches' own colour while they are shown
                    icon: (
                      <LuDroplets
                        className={
                          showPlumes
                            ? "text-emerald-700 dark:text-emerald-300"
                            : undefined
                        }
                      />
                    ),
                    isOn: showPlumes,
                    onToggle: () => setShowPlumes(!showPlumes),
                  },
                ]
              : []
          }
          landPanels={
            hasConversation
              ? [
                  {
                    id: "answers",
                    title: "Answers",
                    priority: 1,
                    home,
                    size: { width: 300, height: 150 },
                    content: <AskAnswers />,
                  },
                ]
              : []
          }
          controls={
            <MapPanel
              className="px-4 pt-2 pb-3"
              // Keep a drag over the text from panning the map
              onPointerMove={(e) => e.stopPropagation()}
            >
              <AskDock water={water?.name ?? null}>
                {water && (
                  <Button
                    variant="outline"
                    className="h-auto max-w-64 text-base"
                    aria-label={`${water.name}: let go`}
                    onClick={onClear}
                  >
                    <span className="truncate">{water.name}</span>
                    <RxCross2 aria-hidden />
                  </Button>
                )}
                {waters.error && (
                  <p role="status" className="self-center text-sm">
                    The waters could not be loaded.
                  </p>
                )}
              </AskDock>
            </MapPanel>
          }
        />
      }
    >
      {children}
    </ExplorerLayout>
  )
}
