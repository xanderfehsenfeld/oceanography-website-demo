"use client"

import { useCallback, useEffect, useRef, useState } from "react"

/**
 * Page state kept in the URL's query string, so a link restores the view.
 *
 * A page describes its parameters once, at module level:
 *
 *   const URL_STATE = {
 *     threshold: oneOf("th", ["2", "3", "5"], "2"),
 *     month: text("t", /^\d{4}-\d{2}$/, null),
 *   }
 *   const { values, set, ready } = useUrlState(URL_STATE)
 *
 * The URL is rewritten in place (history.replaceState: no navigation, no
 * history entries), a moment after the last change. Parameters at their
 * default are left out, and parameters this page doesn't know are kept.
 */
export interface UrlParam<T> {
  key: string
  fallback: T
  /** undefined for text that isn't a valid value (the fallback is used) */
  parse: (raw: string) => T | undefined
  format: (value: T) => string
  /**
   * Other parameters that say the same thing and are dropped from the URL
   * once the page has written this one (see `mapCamera`).
   */
  replaces?: string[]
}

type Schema = Record<string, UrlParam<any>> // eslint-disable-line @typescript-eslint/no-explicit-any
export type UrlValues<S extends Schema> = {
  [K in keyof S]: S[K] extends UrlParam<infer T> ? T : never
}

/** One of a fixed set of words. */
export const oneOf = <T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: T
): UrlParam<T> => ({
  key,
  fallback,
  parse: (raw) => allowed.find((a) => a === raw),
  format: (v) => v,
})

/** Free text matching a pattern; `null` when absent. */
export const text = (
  key: string,
  pattern: RegExp,
  fallback: string | null = null
): UrlParam<string | null> => ({
  key,
  fallback,
  parse: (raw) => (pattern.test(raw) ? raw : undefined),
  format: (v) => v ?? "",
})

/** A fixed-length list of numbers, such as a camera "47.6,-124.9,7". */
export const numbers = (
  key: string,
  length: number,
  digits = 3
): UrlParam<number[] | null> => ({
  key,
  fallback: null,
  parse: (raw) => {
    const parts = raw.split(",").map(Number)
    return parts.length === length && parts.every(Number.isFinite)
      ? parts
      : undefined
  },
  format: (v) => (v ? v.map((n) => +n.toFixed(digits)).join(",") : ""),
})

/**
 * The map's camera, "lat,lng,zoom" (zoom in the site's scale).
 *
 * Every map also opens where a link's `lat`, `lng` and `zoom` say (DeckMap
 * reads those itself, and they win over the page's initial camera). Once
 * the page records its own camera, that is where the map is, so those
 * three are removed: otherwise a reload would go back to where the link
 * pointed, not to where the reader left the map.
 */
export const mapCamera = (key: string): UrlParam<number[] | null> => ({
  ...numbers(key, 3),
  replaces: ["lat", "lng", "zoom"],
})

/** Any number of such lists, such as pins "47.1,-123;48,-124.5". */
export const numberLists = (
  key: string,
  length: number,
  digits = 3
): UrlParam<number[][]> => {
  const one = numbers(key, length, digits)
  return {
    key,
    fallback: [],
    parse: (raw) => {
      const lists = raw.split(";").map((part) => one.parse(part))
      return lists.every((l) => l) ? (lists as number[][]) : undefined
    },
    format: (v) => v.map((l) => one.format(l)).join(";"),
  }
}

export function defaultsOf<S extends Schema>(schema: S): UrlValues<S> {
  const out: Record<string, unknown> = {}
  for (const name in schema) out[name] = schema[name].fallback
  return out as UrlValues<S>
}

/** Values from a query string; anything missing or invalid is the fallback. */
export function parseSearch<S extends Schema>(
  schema: S,
  search: string
): UrlValues<S> {
  const params = new URLSearchParams(search)
  const out: Record<string, unknown> = {}
  for (const name in schema) {
    const { key, parse, fallback } = schema[name]
    const raw = params.get(key)
    out[name] = (raw === null ? undefined : parse(raw)) ?? fallback
  }
  return out as UrlValues<S>
}

/**
 * The query string ("" or "?a=1&b=2") holding `values` and any other keys
 * already in `search`, less what the parameters named in `written` replace.
 */
export function formatSearch<S extends Schema>(
  schema: S,
  values: UrlValues<S>,
  search = "",
  written: Iterable<keyof S> = []
): string {
  const params = new URLSearchParams(search)
  for (const name of written)
    for (const key of schema[name].replaces ?? []) params.delete(key)
  for (const name in schema) {
    const { key, format, fallback } = schema[name]
    const text = format(values[name])
    if (text === "" || text === format(fallback)) params.delete(key)
    else params.set(key, text)
  }
  // Commas, semicolons and colons are legal in a query and far easier to read
  const out = params
    .toString()
    .replace(/%2C/gi, ",")
    .replace(/%3B/gi, ";")
    .replace(/%3A/gi, ":")
  return out ? `?${out}` : ""
}

const WRITE_DELAY_MS = 300

export function useUrlState<S extends Schema>(schema: S) {
  // Defaults first, on the server and in the browser alike; the URL is read
  // after mounting so the first render matches the server's.
  const [values, setValues] = useState(() => defaultsOf(schema))
  const [ready, setReady] = useState(false)
  const latest = useRef(values)
  /** the parameters this page has written since it opened */
  const written = useRef(new Set<keyof S>())
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => {
    const initial = parseSearch(schema, window.location.search)
    latest.current = initial
    // Reading the address bar, which exists only in the browser, once
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setValues(initial)
    setReady(true)
    return () => clearTimeout(timer.current)
  }, [schema])

  const write = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const { pathname, search, hash } = window.location
      const next = formatSearch(
        schema,
        latest.current,
        search,
        written.current
      )
      if (next !== search) {
        // Next.js keeps its router state in history.state: pass it through
        window.history.replaceState(
          window.history.state,
          "",
          pathname + next + hash
        )
      }
    }, WRITE_DELAY_MS)
  }, [schema])

  /** Change some values and re-render. */
  const set = useCallback(
    (patch: Partial<UrlValues<S>>) => {
      latest.current = { ...latest.current, ...patch }
      for (const name in patch) written.current.add(name)
      setValues(latest.current)
      write()
    },
    [write]
  )

  /**
   * Record values in the URL without re-rendering, for things the page only
   * reads when it opens (the map's camera, which changes on every frame of a
   * drag). `values` does not reflect them.
   */
  const record = useCallback(
    (patch: Partial<UrlValues<S>>) => {
      latest.current = { ...latest.current, ...patch }
      for (const name in patch) written.current.add(name)
      write()
    },
    [write]
  )

  return { values, set, record, ready }
}
