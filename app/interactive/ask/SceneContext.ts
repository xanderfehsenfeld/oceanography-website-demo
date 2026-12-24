import { createContext, use } from "react"

import type { Scene } from "./scenes"

/** Which scene is on the map, and how a phrase puts its own there */
export const SceneContext = createContext<{
  shown: string | null
  show: (scene: Scene) => void
}>({ shown: null, show: () => undefined })

export const useShownScene = () => use(SceneContext)
