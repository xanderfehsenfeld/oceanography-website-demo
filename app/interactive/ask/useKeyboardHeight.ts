import { useSyncExternalStore } from "react"

/** Less is a browser's own bars coming and going, px */
const LEAST_PX = 160

const subscribe = (onChange: () => void) => {
  const view = window.visualViewport
  view?.addEventListener("resize", onChange)
  view?.addEventListener("scroll", onChange)
  return () => {
    view?.removeEventListener("resize", onChange)
    view?.removeEventListener("scroll", onChange)
  }
}

const read = () => {
  const view = window.visualViewport
  // Zoomed in with two fingers it is smaller too
  if (!view || view.scale > 1.01) return 0
  const hidden = window.innerHeight - view.height - view.offsetTop
  return hidden > LEAST_PX ? Math.round(hidden) : 0
}

/**
 * How much of the window's bottom the phone's keyboard covers, px. None where
 * the window itself gets smaller, as page.tsx asks Android for.
 */
export const useKeyboardHeight = () =>
  useSyncExternalStore(subscribe, read, () => 0)

/** The most there has been of the window at its width, without a keyboard */
let whole = { width: 0, height: 0 }

const readIsOpen = () => {
  const { innerWidth: width, innerHeight, visualViewport: view } = window
  const height = Math.max(innerHeight, width === whole.width ? whole.height : 0)
  if (width !== whole.width || height !== whole.height)
    whole = { width, height }
  return Boolean(view && view.scale <= 1.01 && height - view.height > LEAST_PX)
}

/** Whether the phone's keyboard is open, also where the window makes room */
export const useKeyboardOpen = () =>
  useSyncExternalStore(subscribe, readIsOpen, () => false)
