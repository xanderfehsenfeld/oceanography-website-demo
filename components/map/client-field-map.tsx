import dynamic from "next/dynamic"

import { ClientMapViewLoadingSkeleton } from "./client-map-view"

// deck.gl needs WebGL, so the map only renders in the browser
const ClientFieldMap = dynamic(() => import("./deck/field-map"), {
  ssr: false,
  loading: ClientMapViewLoadingSkeleton,
})

export default ClientFieldMap
