import { expect, it, vi } from "vitest"

import { memoLast } from "../memo-last"

it("gives back the same object for a key it remembers", () => {
  const make = vi.fn((key: number, by: number) => [key * by])
  const get = memoLast(2, make)
  expect(get(1, 10)).toEqual([10])
  expect(get(1, 10)).toBe(get(1, 10))
  expect(make).toHaveBeenCalledTimes(1)
})

it("forgets the oldest key when it is full", () => {
  const make = vi.fn((key: number) => [key])
  const get = memoLast(2, make)
  const first = get(1)
  const second = get(2)
  get(3)
  expect(get(2)).toBe(second)
  expect(get(1)).not.toBe(first)
})
