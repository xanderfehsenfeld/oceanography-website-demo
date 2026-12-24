"use client"

import {
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
  type ReactNode,
} from "react"
import dynamic from "next/dynamic"
import { useAui } from "@assistant-ui/react"
import { LuDroplets } from "react-icons/lu"
import { RxCross2 } from "react-icons/rx"
import useSWR, { type SWRResponse } from "swr"

import { Button } from "@/components/ui/button"
import { useWideWindow } from "@/components/map/deck/land/map-frame"
import { MapPanel } from "@/components/map/map-panel"
import ExplorerLayout from "@/app/interactive/ocean/_shared/ExplorerLayout"

import { AskAnswers, AskDock, AskProvider, useHasConversation } from "./AskChat"
import { placeFinder, sceneOfPlace, type Place } from "./places"
import { SceneContext } from "./SceneContext"
import { meansThePick, watersNamedIn, type Scene } from "./scenes"
import { CloseScene, SceneDock, SceneLegend } from "./SceneView"
import { useExplore } from "./useExplore"
import { useScene } from "./useScene"
import {
  fetchPlumes,
  fetchWaters,
  type OceanWaters,
  type Plume,
  type Water,
} from "./waters"

const WaterMap = dynamic(() => import("./WaterMap"), { ssr: false })

const HOUR_MS = 3_600_000
/** One list, always the same */
const NO_PLUMES: Plume[] = []

interface Pick {
  water: Water
  lng: number
  lat: number
}

/** Ask anything about the data; a water picked on the map is "here" */
export default function AskExplorer({ children }: { children: ReactNode }) {
  const [pick, setPick] = useState<Pick | null>(null)
  const waters = useSWR("ocean-waters", fetchWaters, {
    revalidateOnFocus: false,
  })
  const plumes = useSWR("ask-plumes", fetchPlumes, { revalidateOnFocus: false })
  const [scene, setScene] = useState<Scene | null>(null)
  const [pointed, setPointed] = useState<Place | null>(null)
  const rivers = plumes.data?.rivers
  const find = useMemo(
    () => (waters.data ? placeFinder(waters.data, rivers ?? []) : null),
    [waters.data, rivers]
  )

  const namedIn = (question: string) =>
    waters.data ? watersNamedIn(question, waters.data) : []

  // Not told when the question is about another water, or the answer may be
  // about the one picked. Names repeat, so it is told where that is too
  const contextFor = (question: string) => {
    const named = namedIn(question)
    return pick && (!named.length || named.includes(pick.water.id))
      ? `The reader picked ${pick.water.name} on the map, at latitude ${pick.lat.toFixed(3)}, longitude ${pick.lng.toFixed(3)}.`
      : ""
  }

  // Off to the water a question names while the answer is being worked out.
  // To the one picked only when that is meant: the question may be about a
  // place that is not known here, and then the answer says where to look
  const lookThere = (question: string) => {
    const named = namedIn(question)
    const ids =
      !named.length && pick && meansThePick(question) ? [pick.water.id] : named
    const water = waters.data?.byId.get(ids[0])
    if (pick && named.length && !named.includes(pick.water.id)) setPick(null)
    if (!water) return
    setScene({
      key: `question-${question}`,
      id: 0,
      layer: "place",
      water: water.name,
      waters: ids,
    })
  }

  return (
    <AskProvider
      contextFor={contextFor}
      onQuestion={lookThere}
      onScene={setScene}
    >
      <SceneContext
        value={{
          shown: scene?.key ?? null,
          show: setScene,
          point: setPointed,
          find,
          visit: (name, place) =>
            waters.data && setScene(sceneOfPlace(name, place, waters.data)),
        }}
      >
        <AskMap
          waters={waters}
          plumes={plumes.data?.plumes}
          pointed={pointed}
          scene={scene}
          onScene={setScene}
          water={pick?.water ?? null}
          onPick={(water, at) => setPick({ water, ...at })}
          onClear={() => setPick(null)}
        >
          {children}
        </AskMap>
      </SceneContext>
    </AskProvider>
  )
}

/** Inside the provider: the map knows whether there are answers to show */
function AskMap({
  waters,
  plumes,
  pointed,
  scene,
  onScene,
  water,
  onPick,
  onClear,
  children,
}: {
  waters: SWRResponse<OceanWaters, unknown>
  plumes: Plume[] | undefined
  pointed: Place | null
  scene: Scene | null
  onScene: (scene: Scene | null) => void
  water: Water | null
  onPick: (water: Water, at: { lng: number; lat: number }) => void
  onClear: () => void
  children: ReactNode
}) {
  const [showPlumes, setShowPlumes] = useState(true)
  const hasConversation = useHasConversation()
  const aui = useAui()
  const isWide = useWideWindow()
  const answer = useScene(scene, waters.data ?? null)
  // With drifters on the map the pointer finds others: while it does, the
  // map, its legend and its time are about those
  const explore = useExplore(answer.driftHours, answer.span)
  const { found } = explore
  const stage =
    found && answer.from !== null
      ? {
          ...answer,
          drifts: found.drifts,
          hour: found.hour,
          time: answer.from + found.hour * HOUR_MS,
        }
      : answer

  // Clearing the conversation gives the whole map back
  const giveBack = useEffectEvent(() => onScene(null))
  useEffect(() => {
    if (!hasConversation) giveBack()
  }, [hasConversation])

  // Always at the bottom of the window
  const dock = (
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
        {waters.error != null && (
          <p role="status" className="self-center text-sm">
            The waters could not be loaded.
          </p>
        )}
      </AskDock>
    </MapPanel>
  )
  const answers = hasConversation && <AskAnswers />
  // A place alone needs no legend or time: the answer names it
  const shownData: Scene | null =
    scene?.layer === "place"
      ? null
      : scene && found
        ? {
            ...scene,
            layer: "drifters",
            water: `From near the pointer, ${found.water}`,
            km: undefined,
          }
        : scene
  return (
    <ExplorerLayout
      about={{
        title: "Ask the Data",
        summary:
          "Ask anything about the sea from Oregon to Vancouver Island: where the water goes, river plumes, tides, temperature, oxygen, now or since 2013.",
      }}
      map={
        <>
          <WaterMap
            waters={waters.data ?? null}
            plumes={(showPlumes && plumes) || NO_PLUMES}
            picked={water}
            pointed={pointed}
            onPick={(picked, at) => {
              onPick(picked, at)
              // Into the question that is being written, if there is one
              const composer = aui.composer()
              const { text } = composer.getState()
              if (
                text.trim() &&
                !text.toLowerCase().includes(picked.name.toLowerCase())
              )
                composer.setText(`${text.trimEnd()} ${picked.name}`)
            }}
            switches={
              plumes?.length && !scene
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
            scene={scene}
            stage={stage}
            onLook={explore.canLook ? explore.look : undefined}
            sidePanel={isWide && answers}
            heightClassName={
              hasConversation ? "max-h-[42dvh] min-h-[42dvh]" : undefined
            }
            landPanels={
              shownData && isWide
                ? [
                    {
                      id: "scene",
                      title: "Legend",
                      priority: 1,
                      size: { width: 260, height: 110 },
                      content: <SceneLegend scene={shownData} stage={stage} />,
                    },
                  ]
                : []
            }
            controls={
              shownData && (
                // Its time is the answer's. A finger never leaves the map, so
                // touching this is what ends the look at other drifters
                <div onPointerDownCapture={() => explore.look(null)}>
                  <SceneDock
                    scene={shownData}
                    stage={stage}
                    onClose={isWide ? () => onScene(null) : undefined}
                  />
                </div>
              )
            }
            footer={isWide && dock}
          />
          {/* On a phone the answers are under the map, both in the window at
            once, and the question's box stays at the window's edge */}
          {!isWide && (
            <>
              {shownData && (
                // A small map has no room for its legend
                <div className="mt-4 flex items-start gap-3 text-xs">
                  <div className="min-w-0 flex-1">
                    <SceneLegend scene={shownData} stage={stage} />
                  </div>
                  <CloseScene onClose={() => onScene(null)} />
                </div>
              )}
              {answers && <div className="mt-4 h-[60dvh]">{answers}</div>}
              <div className="sticky bottom-0 z-30">{dock}</div>
            </>
          )}
        </>
      }
    >
      {children}
    </ExplorerLayout>
  )
}
