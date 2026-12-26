import { createContext, use } from "react"

import type { Piece, Place } from "./places"
import type { Scene } from "./scenes"

/** What is on the map, and how the words of an answer change it */
export const SceneContext = createContext<{
  shown: string | null
  /** Takes the map to what a phrase is about */
  show: (scene: Scene) => void
  /** The same while it is only pointed at: the camera stays */
  peek: (scene: Scene) => void
  /** Outlines a place on the map while its name is pointed at */
  point: (place: Place | null) => void
  /** Finds the places that a text names; null until they are loaded */
  find: ((text: string) => Piece[]) | null
  /** Takes the map to one of them, and picks it if it is one water */
  visit: (name: string, place: Place) => void
}>({
  shown: null,
  show: () => undefined,
  peek: () => undefined,
  point: () => undefined,
  find: null,
  visit: () => undefined,
})

export const useShownScene = () => use(SceneContext)
