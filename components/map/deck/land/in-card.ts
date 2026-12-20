import { createContext } from "react"

/**
 * True for whatever is drawn inside a land panel's card on the map (see
 * land-overlay.tsx). For a component that otherwise draws a card of its
 * own, such as a legend, so that it can leave it off.
 *
 * In a file of its own so that reading it does not load the map code.
 */
export const InLandPanelCard = createContext(false)
