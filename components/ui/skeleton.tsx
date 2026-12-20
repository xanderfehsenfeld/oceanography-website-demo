import * as React from "react"
import { Slot } from "@radix-ui/react-slot"

import { cn } from "@/lib/utils"

/**
 * A placeholder the size of its content. Wrap the content and pass
 * `loading`: while it is true the content keeps its box but is drawn as a
 * pulsing block, hidden from assistive technology; otherwise the content is
 * rendered as it is. With no children it is a plain block to size by class.
 */
function Skeleton({
  loading = true,
  className,
  children,
  ...props
}: React.ComponentProps<"span"> & { loading?: boolean }) {
  if (!loading) return children

  // An element becomes the block itself, so the layout is the loaded one;
  // bare text gets a span
  const Comp = React.isValidElement(children) ? Slot : "span"

  return (
    <Comp
      data-slot="skeleton"
      aria-hidden
      inert
      className={cn(
        "pointer-events-none animate-pulse border-none! bg-foreground/10! bg-none! text-transparent! shadow-none! select-none *:invisible empty:block",
        // An element keeps its own corners
        Comp === "span" && "rounded-sm",
        className
      )}
      {...props}
    >
      {children}
    </Comp>
  )
}

export { Skeleton }
