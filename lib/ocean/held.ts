/**
 * A large typed array, held so that it can be passed as a React prop.
 *
 * In development React logs which props changed on every render, and to do
 * so it lists a changed object's keys. For a typed array that is every
 * index: a field of 620,000 cells cost about 250 ms each time it changed,
 * at every component it passed through, which turned playback into a slide
 * show on a dev server (production builds do not log). A `Held` has no
 * enumerable properties, so there is nothing to list.
 *
 * `hold(array)` gives the same `Held` for the same array, so identity checks
 * (memo, effects, "is this field already on the GPU") work as with the
 * array itself.
 */
export class Held<T extends object> {
  readonly #value: T

  constructor(value: T) {
    this.#value = value
  }

  get array(): T {
    return this.#value
  }
}

const held = new WeakMap<object, Held<object>>()

export function hold<T extends object>(array: T): Held<T>
export function hold<T extends object>(array: T | null | undefined): Held<T> | null
export function hold<T extends object>(array: T | null | undefined) {
  if (!array) return null
  let h = held.get(array)
  if (!h) held.set(array, (h = new Held(array)))
  return h as Held<T>
}
