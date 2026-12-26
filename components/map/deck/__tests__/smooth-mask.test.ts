import { describe, expect, test } from "vitest"

import { ShoreLineExtension, SmoothMaskExtension } from "../smooth-mask"

describe("SmoothMaskExtension", () => {
  const layer = {
    props: {},
    state: {},
    getAttributeManager: () => ({ attributes: {} }),
  }
  const [mask] = SmoothMaskExtension.prototype.getShaders.call(layer as never)
    .modules as {
    name?: string
    instance?: unknown
    inject: Record<string, string>
  }[]

  test("fades the edge in place of deck.gl's in-or-out cut", () => {
    expect(mask.name).toBe("mask")
    expect(mask.inject["fs:DECKGL_FILTER_COLOR"]).toContain("mask_coverage")
    expect(mask.inject["fs:#main-start"]).not.toContain("mask_isInBounds(")
  })

  test("is not given the original module's parsed injections", () => {
    // luma.gl reads `inject` only when a module has no `instance` yet
    expect(mask.instance).toBeUndefined()
  })
})

test("the shore's line is not a fill where there is no mask", () => {
  const layer = {
    props: {},
    state: {},
    getAttributeManager: () => ({ attributes: {} }),
  }
  const [mask] = ShoreLineExtension.prototype.getShaders.call(layer as never)
    .modules as { inject: Record<string, string> }[]
  expect(mask.inject["fs:#main-start"]).toContain("if (!mask.enabled) discard;")
})
