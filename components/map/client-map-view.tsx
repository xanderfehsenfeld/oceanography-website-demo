import dynamic from "next/dynamic"
import { Skeleton } from "@radix-ui/themes"

export const ClientMapViewLoadingSkeleton = () => (
  <Skeleton className="md:h-inherit relative h-full min-h-[60vh] flex-1 md:pl-5"></Skeleton>
)

// deck.gl needs WebGL, so the map only renders in the browser
const ClientMapView = dynamic(() => import("./deck/drifter-map"), {
  ssr: false,
  loading: ClientMapViewLoadingSkeleton,
})

export default ClientMapView
