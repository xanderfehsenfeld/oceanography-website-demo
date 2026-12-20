import dynamic from "next/dynamic"

import { ClientMapViewLoadingSkeleton } from "./client-map-view"

// deck.gl needs WebGL, so the map only renders in the browser
const ClientCurrentsMap = dynamic(() => import("./deck/currents-map"), {
  ssr: false,
  loading: ClientMapViewLoadingSkeleton,
})

export default ClientCurrentsMap
