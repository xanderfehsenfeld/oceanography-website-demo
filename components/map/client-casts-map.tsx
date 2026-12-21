import dynamic from "next/dynamic"

import { ClientMapViewLoadingSkeleton } from "./client-map-view"

// deck.gl needs WebGL, so the map only renders in the browser
const ClientCastsMap = dynamic(() => import("./deck/casts-map"), {
  ssr: false,
  loading: ClientMapViewLoadingSkeleton,
})

export default ClientCastsMap
