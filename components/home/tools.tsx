import type { ReactNode } from "react"
import Link from "next/link"
import type { HomeSection, ToolLink } from "@/settings/home"

import { cn } from "@/lib/utils"

import { Clip } from "./clip"
import { toolMedia } from "./media"
import { SectionHeading } from "./section-heading"

export function ToolCard({
  tool: { href, title, icon: Icon, media, still },
  className,
}: {
  tool: ToolLink
  className?: string
}) {
  return (
    <Link
      href={href}
      data-clip-card
      className={cn(
        "group flex flex-col rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring",
        className
      )}
    >
      <Clip
        {...toolMedia(media, still)}
        sizes="(min-width: 1024px) 240px, (min-width: 640px) 33vw, 50vw"
        className="aspect-[8/5] rounded-lg border transition-shadow duration-300 group-hover:shadow-lg"
      />
      <div className="flex gap-2.5 px-0.5 pt-3">
        <Icon
          aria-hidden
          className="mt-0.5 size-4.5 shrink-0 text-home-accent"
        />
        <h3 className="font-semibold underline-offset-4 group-hover:underline">
          {title}
        </h3>
      </div>
    </Link>
  )
}

/** A group of the interactive tools, in the menu's order */
export function ToolSections({
  section: { id, title, icon, links },
  children,
}: {
  section: HomeSection<ToolLink>
  /** Above the cards: a tool shown larger, which is not among them */
  children?: ReactNode
}) {
  return (
    <section aria-labelledby={`home-${id}`}>
      <SectionHeading id={`home-${id}`} icon={icon} title={title} />
      {children}
      <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 sm:gap-x-5 lg:grid-cols-5">
        {links.map((tool) => (
          <ToolCard key={tool.href} tool={tool} />
        ))}
      </div>
    </section>
  )
}
