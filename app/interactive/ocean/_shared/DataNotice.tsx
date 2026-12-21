import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

/** Above an explorer's map: some of its data could not be loaded. */
export default function DataNotice({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}) {
  return (
    <p
      role="alert"
      data-testid="data-missing"
      className={cn(
        "not-prose mb-2 rounded border border-amber-600/50 bg-amber-50 px-3 py-2 text-sm text-[#4a3b12] md:mx-2 md:mt-2 dark:border-amber-400/40 dark:bg-amber-950/40 dark:text-amber-100",
        className
      )}
    >
      {children}
    </p>
  )
}
