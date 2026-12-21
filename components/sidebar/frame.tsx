"use client"

import { ReactNode } from "react"
import { usePathname } from "next/navigation"

import { Sidebar } from "@/components/sidebar"
import { hasPageMenu } from "@/components/sidebar/pagemenu"

/**
 * The page beside its menu. This belongs to the root layout, not to the
 * layouts of `/docs` and `/interactive`: a layout is thrown away on the way
 * from one to the other, and the menu's scroll position and folded sections
 * would go with it.
 */
export function SidebarFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  if (!hasPageMenu(pathname)) return children

  return (
    // A page whose map fills the window (`data-map-frame`) has no margins
    <div className="group/page flex items-start gap-10 md:has-[[data-map-frame]]:gap-0">
      <Sidebar />
      <div className="min-w-0 flex-1 pt-5 md:group-has-[[data-map-frame]]/page:pt-0">
        {children}
      </div>
    </div>
  )
}
