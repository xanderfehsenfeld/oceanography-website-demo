"use client"

import { useLayoutEffect, useRef } from "react"
import { usePathname } from "next/navigation"

import { Routes } from "@/lib/pageroutes"
import { Separator } from "@/components/ui/separator"
import SubLink from "@/components/sidebar/sublink"

/** Whether the page at this path is one of those in the menu's sections */
export function hasPageMenu(pathname: string) {
  return /^\/(docs|interactive)(\/|$)/.test(pathname)
}

function scrollParent(node: HTMLElement) {
  let parent = node.parentElement
  while (parent) {
    const scrolls = /auto|scroll/.test(getComputedStyle(parent).overflowY)
    if (scrolls && parent.scrollHeight > parent.clientHeight) return parent
    parent = parent.parentElement
  }
  return null
}

/**
 * Scrolls the menu, and only the menu, to the current page's link. A link
 * that can be seen already stays where it is, so a click in the menu never
 * moves it.
 */
function revealCurrent(menu: HTMLElement, behavior: ScrollBehavior) {
  const link = menu.querySelector<HTMLElement>('[aria-current="page"]')
  const scroller = link && scrollParent(menu)
  // The window scrolls the page, not the menu
  if (!scroller || scroller === document.documentElement) return

  const row = link.getBoundingClientRect()
  const view = scroller.getBoundingClientRect()
  if (row.top >= view.top && row.bottom <= view.bottom) return

  const middle = (view.top + view.bottom) / 2
  scroller.scrollBy({
    top: (row.top + row.bottom) / 2 - middle,
    behavior,
  })
}

/** When no section is opening or closing, and the menu has its full height */
async function settled(menu: HTMLElement) {
  // More than once: Radix measures a section by starting its animation again,
  // which ends the first one early
  for (;;) {
    const running = menu
      .getAnimations({ subtree: true })
      .filter((a) => a.playState === "running")
    if (!running.length) return
    await Promise.allSettled(running.map((a) => a.finished))
  }
}

export function PageMenu({ isSheet = false }) {
  const pathname = usePathname()
  const ref = useRef<HTMLDivElement>(null)
  const arrived = useRef(false)

  useLayoutEffect(() => {
    const menu = ref.current
    if (!menu) return
    let stale = false
    // At once on arrival; later the menu is in view, and glides
    const glide =
      arrived.current &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    arrived.current = true

    // Before the next paint, unless a folded section is opening around the page
    settled(menu).then(() => {
      if (!stale) revealCurrent(menu, glide ? "smooth" : "instant")
    })
    return () => {
      stale = true
    }
  }, [pathname])

  if (!hasPageMenu(pathname)) return null

  return (
    <div ref={ref} className="flex flex-col gap-3.5 pr-2 pb-6">
      {Routes.map((item, index) => {
        if ("spacer" in item) {
          return <Separator key={`spacer-${index}`} className="my-2" />
        }
        return (
          <div key={item.title + index}>
            {item.heading && (
              <div className="mb-4 text-sm font-bold">{item.heading}</div>
            )}
            <SubLink
              {...{
                ...item,
                href: `${item.href}`,
                level: 0,
                isSheet,
              }}
            />
          </div>
        )
      })}
    </div>
  )
}
