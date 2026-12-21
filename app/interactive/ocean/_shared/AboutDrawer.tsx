"use client"

import { useEffect, useEffectEvent, useRef, type ReactNode } from "react"
import { RxCross2 } from "react-icons/rx"

import { Button } from "@/components/ui/button"
import { Typography } from "@/components/ui/typography"

/**
 * The page's explanation, over the right side of a map that fills the
 * window, from top to bottom: over the time controls too, and any plot under
 * the map. What is left of them keeps working beside it. On a phone it is simply the text
 * under the map.
 *
 * Always in the page, open or not, so that search engines and the browser's
 * reader mode have it.
 */
export default function AboutDrawer({
  title,
  open,
  isWide,
  onClose,
  children,
}: {
  title: string
  open: boolean
  isWide: boolean
  onClose: () => void
  children: ReactNode
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const openedFrom = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!open) return
    openedFrom.current = document.activeElement as HTMLElement | null
    heading.current?.focus({ preventScroll: true })
    return () => openedFrom.current?.focus({ preventScroll: true })
  }, [open])

  const escape = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented) return
    // Handled: a card open on the map stays. (Listening on the way down, so
    // before the map does.)
    e.preventDefault()
    onClose()
  })
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => escape(e)
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [open])

  return (
    <aside
      aria-label="About this page"
      data-testid="about-drawer"
      data-open={open}
      inert={isWide && !open}
      className={
        "max-md:mt-8 md:absolute md:top-0 md:right-0 md:bottom-0 md:z-30 md:flex md:w-[min(28rem,60%)] md:flex-col " +
        "motion-reduce:transition-none! md:border-l md:bg-background md:shadow-lg md:duration-300 " +
        // Visible from the first moment when opening, or it could not be
        // given the focus; when closing, until it has slid away
        (open
          ? "md:transition-[translate]"
          : "md:invisible md:translate-x-full md:transition-[translate,visibility]")
      }
    >
      <div className="flex items-start gap-2 border-b px-5 py-3 max-md:hidden">
        <h2
          ref={heading}
          tabIndex={-1}
          className="flex-1 text-lg leading-snug font-semibold outline-none"
        >
          {title}
        </h2>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Close the text"
          title="Close"
          className="-mr-2 cursor-pointer"
          onClick={onClose}
        >
          <RxCross2 />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto md:px-5 md:pb-4">
        <Typography>{children}</Typography>
      </div>
    </aside>
  )
}
