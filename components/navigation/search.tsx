"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import dynamic from "next/dynamic"
import { LuSearch } from "react-icons/lu"

// Everything but this button (the dialog, the search worker, the index) is
// in its own chunk, fetched when search is first reached for.
const loadDialog = () => import("@/components/navigation/search-dialog")
const SearchDialog = dynamic(loadDialog, { ssr: false })

const isTypingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))

export default function Search() {
  const [isOpen, setIsOpen] = useState(false)
  // The dialog stays mounted once used, so closing can animate
  const [wasOpened, setWasOpened] = useState(false)

  const returnFocusTo = useRef<Element | null>(null)

  const open = useCallback(() => {
    returnFocusTo.current = document.activeElement
    setWasOpened(true)
    setIsOpen(true)
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const commandK =
        event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)
      const slash =
        event.key === "/" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !isTypingTarget(event.target)

      if (commandK || slash) {
        event.preventDefault()
        open()
      }
    }

    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open])

  return (
    <>
      <button
        type="button"
        onClick={open}
        // Fetch the dialog's code while the pointer is still on its way
        onPointerEnter={loadDialog}
        onFocus={loadDialog}
        aria-haspopup="dialog"
        aria-keyshortcuts="/ Control+K Meta+K"
        className="flex h-9 max-w-md flex-1 cursor-pointer items-center gap-2 rounded-md border bg-background px-3 text-sm text-muted-foreground shadow outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:w-56"
      >
        <LuSearch className="h-4 w-4 shrink-0" />
        <span className="flex-1 text-left">Search</span>
        <kbd className="hidden rounded border px-1.5 text-[11px] leading-5 md:inline">
          /
        </kbd>
      </button>
      {wasOpened && (
        <SearchDialog
          open={isOpen}
          onOpenChange={setIsOpen}
          returnFocusTo={returnFocusTo}
        />
      )}
    </>
  )
}
