import { createContext, use } from "react"

import type { Piece, Place } from "./places"
import type { Scene } from "./scenes"

/** What is on the map, and how the words of an answer change it */
export const SceneContext = createContext<{
  shown: string | null
  show: (scene: Scene) => void
  /** Outlines a place on the map while its name is pointed at */
  point: (place: Place | null) => void
  /** Finds the places that a text names; null until they are loaded */
  find: ((text: string) => Piece[]) | null
  /** Takes the map to one of them */
  visit: (name: string, place: Place) => void
}>({
  shown: null,
  show: () => undefined,
  point: () => undefined,
  find: null,
  visit: () => undefined,
})

export const useShownScene = () => use(SceneContext)
