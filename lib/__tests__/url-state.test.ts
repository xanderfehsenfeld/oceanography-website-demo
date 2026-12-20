import { describe, expect, it } from "vitest"

import {
  defaultsOf,
  formatSearch,
  numberLists,
  numbers,
  oneOf,
  parseSearch,
  text,
} from "../url-state"

const schema = {
  threshold: oneOf("th", ["2", "3", "5"] as const, "2"),
  month: text("t", /^\d{4}-\d{2}$/),
  camera: numbers("c", 3),
  pins: numberLists("p", 2),
}

describe("url state", () => {
  it("falls back for missing and invalid values", () => {
    expect(parseSearch(schema, "")).toEqual(defaultsOf(schema))
    expect(parseSearch(schema, "?th=4&t=September&c=1,2&p=1,2;x,3")).toEqual({
      threshold: "2",
      month: null,
      camera: null,
      pins: [],
    })
  })

  it("reads what it writes", () => {
    const values = {
      threshold: "5" as const,
      month: "2015-09",
      camera: [47.6, -122.95, 10.5],
      pins: [
        [47.4, -123.1],
        [48, -124.5],
      ],
    }
    const search = formatSearch(schema, values)
    expect(search).toBe(
      "?th=5&t=2015-09&c=47.6,-122.95,10.5&p=47.4,-123.1;48,-124.5"
    )
    expect(parseSearch(schema, search)).toEqual(values)
  })

  it("leaves defaults out and keeps parameters it doesn't own", () => {
    expect(formatSearch(schema, defaultsOf(schema), "?utm=x&th=3")).toBe(
      "?utm=x"
    )
    expect(formatSearch(schema, defaultsOf(schema))).toBe("")
  })

  it("rounds numbers", () => {
    expect(
      formatSearch(schema, {
        ...defaultsOf(schema),
        camera: [47.123456, -122, 9],
      })
    ).toBe("?c=47.123,-122,9")
  })
})
