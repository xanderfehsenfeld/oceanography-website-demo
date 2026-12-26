import { describe, expect, it } from "vitest"

import { parseSearch } from "@/lib/url-state"
import { FORECAST_URL_STATE } from "@/app/interactive/ocean/forecast/url-state"

import { explorerLink } from "../explorer-link"
import { movieById, MOVIES } from "../movies"

const WINDOW = { width: 1440, height: 900 }
const link = (id: string) => explorerLink(movieById(id)!, WINDOW, "metric")

describe("a movie's View more link", () => {
  it.each(MOVIES.filter((m) => !m.drifters).map((m) => [m.id, m] as const))(
    "%s opens the forecast page on what the movie shows",
    (_, movie) => {
      const [path, search] = explorerLink(movie, WINDOW, "metric").href.split(
        "?"
      )
      expect(path).toBe("/interactive/ocean/forecast")
      const opened = parseSearch(FORECAST_URL_STATE, search ?? "")
      expect(opened).toMatchObject({
        region: movie.region,
        variable: movie.variable,
        level: movie.level,
      })
      if (movie.region === "full" && movie.bounds) {
        const [lat, lng] = opened.camera!
        expect(lat).toBeGreaterThan(movie.bounds.south)
        expect(lat).toBeLessThan(movie.bounds.north)
        expect(lng).toBeGreaterThan(movie.bounds.west)
        expect(lng).toBeLessThan(movie.bounds.east)
      } else expect(opened.camera).toBeNull()
    }
  )

  it("goes closer for a smaller area", () => {
    const zoom = (id: string) =>
      parseSearch(FORECAST_URL_STATE, link(id).href.split("?")[1]).camera![2]
    expect(zoom("P1_Psouth_salt_top")).toBeGreaterThan(zoom("P1_PS_temp_top"))
  })

  it("sends the currents to the drifters they are drawn from", () => {
    expect(link("P1_PS_speed_top").href).toBe(
      "/interactive/drifters/pugetsound"
    )
    expect(link("P1_wgh_speed_top").href).toBe(
      "/interactive/drifters/willapaandgrays"
    )
  })
})
