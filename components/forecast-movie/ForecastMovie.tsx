"use client"

import dynamic from "next/dynamic"

import { movieById } from "./movies"

// deck.gl needs WebGL, so the figure only renders in the browser
const MovieView = dynamic(() => import("./MovieView"), {
  ssr: false,
  loading: () => (
    <div className="not-prose my-4 h-[clamp(25rem,calc(100vh-25rem),42rem)] animate-pulse rounded-md bg-muted" />
  ),
})

/**
 * One of LiveOcean's forecast movies, as an interactive figure for the
 * docs pages: `<ForecastMovie id="P1_PS_temp_top" />` (ids in movies.ts,
 * the names of LiveOcean's movie files).
 */
export default function ForecastMovie({ id }: { id: string }) {
  const spec = movieById(id)
  if (!spec) return <p>Unknown forecast movie: {id}</p>
  return <MovieView spec={spec} />
}
