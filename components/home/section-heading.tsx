import type { ReactNode } from "react"
import type { IconType } from "react-icons"

/** A section's title: its icon, its name and a sentence on what is in it */
export function SectionHeading({
  id,
  icon: Icon,
  title,
  children,
}: {
  id?: string
  icon: IconType
  title: string
  children?: ReactNode
}) {
  return (
    <div className="mb-5">
      <h2
        id={id}
        className="flex scroll-mt-20 items-center gap-3 font-chart text-2xl sm:text-3xl"
      >
        <Icon aria-hidden className="size-6 shrink-0 text-home-accent" />
        {title}
      </h2>
      {children && (
        <p className="mt-2 max-w-2xl text-muted-foreground">{children}</p>
      )}
    </div>
  )
}
