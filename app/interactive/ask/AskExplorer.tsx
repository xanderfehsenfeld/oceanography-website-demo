"use client"

import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react"
import dynamic from "next/dynamic"
import { useAui, useAuiState } from "@assistant-ui/react"
import { LuDroplets } from "react-icons/lu"
import { RxCross2 } from "react-icons/rx"
import useSWR, { type SWRResponse } from "swr"

import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useWideWindow } from "@/components/map/deck/land/map-frame"
import { MapPanel } from "@/components/map/map-panel"
import ExplorerLayout from "@/app/interactive/ocean/_shared/ExplorerLayout"

import AnswersDrawer, { heightOf, type Rest } from "./AnswersDrawer"
import {
  AskAnswers,
  AskDock,
  AskDockSkeleton,
  AskProvider,
  useAskEnabled,
  useChoices,
  useHasConversation,
  useIsWorkingItOut,
} from "./AskChat"
import { useBuoys } from "./buoys"
import { withGridIn } from "./gridCells"
import { placeFinder, sceneOfPlace, type Place } from "./places"
import { SceneContext, useShownScene } from "./SceneContext"
import {
  isAboutAnother,
  meansThePick,
  tideIn,
  wantsDrifters,
  wantsSection,
  wantsTilt,
  watersNamedIn,
  type Scene,
} from "./scenes"
import { SceneCard, SceneDock, SceneLegend } from "./SceneView"
import { useExplore } from "./useExplore"
import { useKeyboardHeight, useKeyboardOpen } from "./useKeyboardHeight"
import { useScene } from "./useScene"
import {
  fetchPlumes,
  fetchWaters,
  type OceanWaters,
  type Plume,
  type Water,
} from "./waters"

const DOCK = "px-4 pt-2 pb-3 max-md:px-3 max-md:pb-2"

/**
 * While the map's code is fetched, which is large: as much room as the map
 * takes. In a wide window the chat is a part of the map and comes with it.
 */
function MapLoading() {
  const isWide = useWideWindow()
  // Asked for now, not when the map is there
  useAskEnabled()
  return (
    <div className="flex flex-col md:absolute md:inset-0">
      <Skeleton className="min-h-[60dvh] flex-1 rounded-none motion-reduce:animate-none md:min-h-0" />
      {isWide && (
        // The server takes every window for wide, so a phone has this at first
        <MapPanel className={`${DOCK} max-md:sticky max-md:bottom-0`}>
          <AskDockSkeleton />
        </MapPanel>
      )}
    </div>
  )
}

const WaterMap = dynamic(() => import("./WaterMap"), {
  ssr: false,
  loading: MapLoading,
})

const HOUR_MS = 3_600_000
/** One list, always the same */
const NO_PLUMES: Plume[] = []

interface Pick {
  water: Water
  /** Where it was clicked. Not known for one picked by its name */
  at?: { lng: number; lat: number; depth: number | null }
}

/** Ask anything about the data; a water picked on the map, or by its name in
 * an answer, is "here" */
export default function AskExplorer({ children }: { children: ReactNode }) {
  const [pick, setPick] = useState<Pick | null>(null)
  const waters = useSWR("ocean-waters", fetchWaters, {
    revalidateOnFocus: false,
  })
  const plumes = useSWR("ask-plumes", fetchPlumes, { revalidateOnFocus: false })
  /** The one picked: by a click, or come with an answer */
  const [scene, setSceneShown] = useState<Scene | null>(null)
  /** Shown in its place while it is pointed at in an answer */
  const [peeked, setPeeked] = useState<Scene | null>(null)
  /** Come with a click on the map, where the reader finds their own way: the
   * camera stays where it is */
  const [isHere, setIsHere] = useState(false)
  /** Come with an answer, not asked for by a click: the camera has gone to
   * the water of the question and moves again only if it must */
  const [isArriving, setIsArriving] = useState(false)
  /** Clicked while the map shows the model's grid, which is then there too */
  const [gridIn, setGridIn] = useState<Water[] | null>(null)
  const setScene = (scene: Scene | null) => {
    setGridIn(null)
    setSceneShown(scene)
    setPeeked(null)
    setIsHere(false)
    setIsArriving(false)
  }
  const setSceneHere = (scene: Scene) => {
    setScene(scene)
    setIsHere(true)
  }
  const [pointed, setPointed] = useState<Place | null>(null)
  const buoys = useBuoys()
  const rivers = plumes.data?.rivers
  const pickedId = pick?.water.id
  const find = useMemo(
    () =>
      waters.data ? placeFinder(waters.data, rivers ?? [], pickedId) : null,
    [waters.data, rivers, pickedId]
  )

  const namedIn = (question: string) =>
    waters.data ? watersNamedIn(question, waters.data, pickedId) : []

  const letGo = () => {
    setPick(null)
    setGridIn(null)
    // The grid is all there again: not a reason to go anywhere
    if (scene?.layer === "grid") setIsHere(true)
  }

  const leavesThePick = (question: string) =>
    !!pick &&
    !!waters.data &&
    isAboutAnother(question, waters.data, pick.water.id, rivers)

  // Not told when the question is about another water, or the answer may be
  // about the one picked
  const contextFor = (question: string) =>
    pick && !leavesThePick(question)
      ? `The reader picked ${pick.water.name} on the map${
          pick.at
            ? `, at latitude ${pick.at.lat.toFixed(3)}, longitude ${pick.at.lng.toFixed(3)}${
                // The map was about what is below the surface
                pick.at.depth === null
                  ? ""
                  : `, on the sea floor, ${Math.round(pick.at.depth)} m deep`
              }`
            : ""
        }.`
      : ""

  // Off to the water a question names while the answer is being worked out.
  // To the one picked only when that is meant: the question may be about a
  // place that is not known here, and then the answer says where to look
  const lookThere = (question: string) => {
    buoys.clear()
    const named = namedIn(question)
    const ids =
      !named.length && pick && meansThePick(question) ? [pick.water.id] : named
    const water = waters.data?.byId.get(ids[0])
    // Nor is it "here" for the questions after this one
    if (leavesThePick(question)) letGo()
    if (!water) return
    // The answer to which one is meant: from now on it is that one
    if (question.trim() === water.name) setPick({ water })
    setScene({
      key: `question-${question}`,
      id: 0,
      layer: "place",
      water: water.name,
      waters: ids,
      isAsked: true,
      isTilted: wantsTilt(question),
      isWaiting: wantsDrifters(question) || wantsSection(question),
    })
  }

  // The whole model's grid is only shown where a water is picked, if one is
  const pickedWater = pick?.water
  const shown = useMemo(() => {
    const asked = peeked ?? scene
    if (asked?.layer !== "grid") return asked
    const isWhole = !asked.waters.length
    return withGridIn(
      asked,
      (!peeked && gridIn) || (isWhole && pickedWater ? [pickedWater] : [])
    )
  }, [peeked, scene, gridIn, pickedWater])

  return (
    <AskProvider
      water={pick?.water.name ?? null}
      contextFor={contextFor}
      onQuestion={lookThere}
      onScene={(scene) => {
        setScene(scene)
        setIsArriving(true)
      }}
    >
      <SceneContext
        value={{
          shown: scene?.key ?? null,
          show: setScene,
          peek: setPeeked,
          point: setPointed,
          find,
          buoys: buoys.shown,
          pointBuoy: buoys.point,
          keepBuoy: buoys.keep,
          toggleBuoy: buoys.toggle,
          visit: (name, place) => {
            if (!waters.data) return
            const there = sceneOfPlace(name, place, waters.data)
            setScene(there)
            // One water is picked too: the next question can be about it. The
            // one picked before is let go when the map leaves it
            const [id, ...others] = place.waters
            const water = others.length ? undefined : waters.data.byId.get(id)
            if (water) setPick({ water })
            else if (pickedId && !there.waters.includes(pickedId)) setPick(null)
          },
        }}
      >
        <AskMap
          waters={waters}
          plumes={plumes.data?.plumes}
          pointed={pointed}
          scene={shown}
          isPointedAt={peeked !== null}
          isPeek={peeked !== null || isHere}
          isArriving={isArriving}
          onScene={setScene}
          onGiveBack={() => {
            setScene(null)
            buoys.clear()
          }}
          water={pick?.water ?? null}
          onPick={(water, at) => {
            setPick({ water, at })
            // The tide of one water gives way to that of the one picked
            const tide = scene && tideIn(scene, water)
            if (tide) setSceneHere(tide)
            if (scene?.layer !== "grid") return
            const before =
              gridIn ?? (pick && !scene.waters.length ? [pick.water] : [])
            setGridIn([...before.filter(({ id }) => id !== water.id), water])
            setIsHere(true)
          }}
          onClear={letGo}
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
  scene: asked,
  isPointedAt,
  isPeek,
  isArriving,
  onScene,
  onGiveBack,
  water,
  onPick,
  onClear,
  children,
}: {
  waters: SWRResponse<OceanWaters, unknown>
  plumes: Plume[] | undefined
  pointed: Place | null
  scene: Scene | null
  isPointedAt: boolean
  isPeek: boolean
  isArriving: boolean
  onScene: (scene: Scene | null) => void
  /** The conversation is cleared */
  onGiveBack: () => void
  water: Water | null
  onPick: (water: Water, at: NonNullable<Pick["at"]>) => void
  onClear: () => void
  children: ReactNode
}) {
  const [showPlumes, setShowPlumes] = useState(true)
  const hasConversation = useHasConversation()
  const choices = useChoices()
  const isWorkingItOut = useIsWorkingItOut()
  const aui = useAui()
  const isWide = useWideWindow()
  const answer = useScene(asked, waters.data ?? null, isPointedAt)
  const { tide } = answer
  const scene = useMemo(
    () => asked && (asked.tide || !tide ? asked : { ...asked, tide }),
    [asked, tide]
  )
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
  const giveBack = useEffectEvent(onGiveBack)
  useEffect(() => {
    if (!hasConversation) giveBack()
  }, [hasConversation])

  // On a phone the map, the answers and the question's box are one window
  // high once there are answers, so that what an answer shows is in view
  const [isFullscreen, setIsFullscreen] = useState(false)
  const isFramed = !isWide && (hasConversation || isFullscreen)
  const frame = useRef<HTMLDivElement>(null)
  const keyboard = useKeyboardHeight()

  // There the answers are a drawer over the map
  const [rest, setRest] = useState<Rest>("half")
  const region = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(0)
  useEffect(() => {
    if (isWide || !region.current) return
    const observer = new ResizeObserver(([entry]) =>
      setRoom(entry.contentRect.height)
    )
    observer.observe(region.current)
    return () => observer.disconnect()
  }, [isWide])
  const hasDrawer = !isWide && hasConversation
  // While a question is typed the keyboard leaves little room: that is the
  // map's. A keyboard can be put away with the question's box still in focus
  const [isInBox, setIsInBox] = useState(false)
  const isTyping = useKeyboardOpen() && isInBox && hasDrawer
  // It makes way for what an answer shows, and comes up for a new question
  const questions = useAuiState(({ thread }) => thread.messages.length)
  const { open: buoy } = useShownScene().buoys
  const [shownWith, setShownWith] = useState({ scene: asked, questions, buoy })
  if (
    shownWith.scene !== asked ||
    shownWith.questions !== questions ||
    shownWith.buoy !== buoy
  ) {
    setShownWith({ scene: asked, questions, buoy })
    // Asked: the keyboard goes, and the answer has its place
    if (
      shownWith.questions !== questions ||
      ((scene || buoy) && rest === "full")
    )
      setRest("half")
  }
  useEffect(() => {
    if (hasConversation && !isWide && !isFullscreen)
      frame.current?.scrollIntoView({ block: "start" })
  }, [hasConversation, isWide, isFullscreen])

  // Sending with the keyboard's own key leaves the box in focus
  useEffect(() => {
    if (questions && !isWide && document.activeElement instanceof HTMLElement)
      document.activeElement.blur()
  }, [questions, isWide])

  // Always at the bottom of the window
  const dock = (
    <MapPanel
      className={DOCK}
      // Keep a drag over the text from panning the map
      onPointerMove={(e) => e.stopPropagation()}
    >
      <AskDock water={water?.name ?? null} isSmall={!isWide}>
        {/* On a phone it is let go by a second tap on it */}
        {water && isWide && (
          <Button
            variant="outline"
            className="h-auto max-w-80 text-base"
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
            into: undefined,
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
        <div
          ref={frame}
          data-fullscreen-frame
          data-over-window={isFullscreen || undefined}
          className={
            isWide
              ? "contents"
              : isFullscreen
                ? "fixed inset-0 z-10 flex flex-col bg-background pb-(--keyboard)"
                : isFramed
                  ? "flex h-[calc(100dvh-4rem-var(--keyboard))] scroll-mt-16 flex-col max-sm:-mx-5"
                  : undefined
          }
          style={{ "--keyboard": `${keyboard}px` } as CSSProperties}
        >
          <div
            ref={region}
            className={
              isWide
                ? "contents"
                : `relative flex-1 ${isFramed ? "flex min-h-0 flex-col" : ""}`
            }
          >
            <WaterMap
              waters={waters.data ?? null}
              plumes={(showPlumes && plumes) || NO_PLUMES}
              picked={water}
              pointed={pointed}
              onFullscreenChange={setIsFullscreen}
              onPick={(picked, at) => {
                const composer = aui.composer()
                const { text } = composer.getState()
                if (
                  !isWide &&
                  picked.id === water?.id &&
                  !text.trim() &&
                  !(scene && tideIn(scene, picked))
                )
                  return onClear()
                onPick(picked, at)
                // Pointing at one of them answers which one is meant
                if (!text.trim() && choices?.includes(picked.name))
                  return aui.thread().append(picked.name)
                // Into the question that is being written, if there is one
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
              isPointedAt={isPointedAt}
              isPeek={isPeek}
              isArriving={isArriving}
              // Then until what the answer shows is there to be drawn
              isLoading={isWorkingItOut || (isArriving && answer.isWaiting)}
              // Until the conversation is cleared
              staysPut={hasConversation}
              stage={stage}
              onLook={explore.canLook ? explore.look : undefined}
              sidePanel={isWide && answers}
              heightClassName={
                isFramed ? "min-h-0" : "max-h-[60dvh] min-h-[60dvh]"
              }
              landPanels={
                shownData && isWide
                  ? [
                      {
                        id: "scene",
                        title: "Legend",
                        priority: 1,
                        size: { width: 260, height: 110 },
                        content: (
                          <SceneLegend scene={shownData} stage={stage} />
                        ),
                      },
                    ]
                  : []
              }
              controls={
                hasDrawer ? (
                  // What lies under the drawer: the credits are above it, and
                  // the camera keeps to what is left. Not all of the map when
                  // the drawer is up, as it comes down for whatever is shown
                  <div
                    style={{
                      height: isTyping
                        ? 0
                        : heightOf(rest === "full" ? "half" : rest, room),
                    }}
                  />
                ) : shownData && isWide ? (
                  // Its time is the answer's. A finger never leaves the map, so
                  // touching this is what ends the look at other drifters
                  <div onPointerDownCapture={() => explore.look(null)}>
                    <SceneDock
                      scene={shownData}
                      stage={stage}
                      onClose={() => onScene(null)}
                    />
                  </div>
                ) : undefined
              }
              footer={isWide && dock}
            />
            {shownData && !isWide && (
              <div onPointerDownCapture={() => explore.look(null)}>
                <SceneCard
                  scene={shownData}
                  stage={stage}
                  onClose={() => onScene(null)}
                  // In fullscreen the button for the theme is in the corner
                  className={`absolute right-2.5 z-20 ${isFullscreen ? "top-16" : "top-2.5"}`}
                />
              </div>
            )}
            {hasDrawer && room > 0 && (
              <AnswersDrawer
                rest={rest}
                onRest={setRest}
                room={room}
                isHidden={isTyping}
              >
                {answers}
              </AnswersDrawer>
            )}
          </div>
          {!isWide && (
            <div
              onFocus={({ target }) =>
                setIsInBox(target instanceof HTMLTextAreaElement)
              }
              onBlur={() => setIsInBox(false)}
              className={
                isFramed ? "shrink-0" : "sticky bottom-(--keyboard) z-30"
              }
            >
              {dock}
            </div>
          )}
        </div>
      }
    >
      {children}
    </ExplorerLayout>
  )
}
