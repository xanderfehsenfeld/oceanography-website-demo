import { createContext, use } from "react"

import type { Piece, Place } from "./places"
import type { Scene } from "./scenes"

/** What is on the map, and how the words of an answer change it */
export const SceneContext = createContext<{
  /** The key of the scene last picked, whatever is pointed at */
  shown: string | null
  /** Takes the map to what a phrase is about */
  show: (scene: Scene) => void
  /** The same only while it is pointed at: the camera stays, and null goes
   * back to what was picked */
  peek: (scene: Scene | null) => void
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
