import Link from "next/link"
import { TOOL_GROUPS, type ToolLink } from "@/settings/home"

import { cn } from "@/lib/utils"

import { Clip } from "./clip"
import { toolMedia } from "./media"
import { SectionHeading } from "./section-heading"

export function ToolCard({
  tool: { href, title, blurb, icon: Icon, media, still },
  shape = "small",
  className,
}: {
  tool: ToolLink
  /** `tall` fills the height of its grid area, `wide` is half the page */
  shape?: "small" | "wide" | "tall"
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
        sizes={
          shape !== "small"
            ? "(min-width: 1024px) 620px, 100vw"
            : "(min-width: 1024px) 310px, 50vw"
        }
        className={cn(
          "aspect-[8/5] rounded-lg border transition-shadow duration-300 group-hover:shadow-lg",
          shape === "tall" && "lg:aspect-auto lg:flex-1",
          shape === "wide" && "lg:aspect-[2/1]"
        )}
      />
      <div className="flex gap-2.5 px-0.5 pt-3">
        <Icon
          aria-hidden
          className="mt-0.5 size-4.5 shrink-0 text-home-accent"
        />
        <div>
          <h3 className="font-semibold underline-offset-4 group-hover:underline">
            {title}
          </h3>
          <p
            className={cn(
              "text-sm text-muted-foreground",
              // Half a phone's width: the name has to do
              shape === "small" && "max-sm:hidden"
            )}
          >
            {blurb}
          </p>
        </div>
      </div>
    </Link>
  )
}

/** Every interactive tool, by what it answers; the first of five is large */
export function ToolSections() {
  return (
    <>
      {TOOL_GROUPS.map(({ id, title, blurb, icon, tools }) => (
        <section key={id} aria-labelledby={`home-${id}`}>
          <SectionHeading id={`home-${id}`} icon={icon} title={title}>
            {blurb}
          </SectionHeading>
          <div
            className={cn(
              "grid grid-cols-2 gap-x-4 gap-y-7 sm:gap-x-5",
              tools.length > 2 && "lg:grid-cols-4"
            )}
          >
            {tools.map((tool, i) => {
              const isTall = i === 0 && tools.length === 5
              return (
                <ToolCard
                  key={tool.href}
                  tool={tool}
                  shape={
                    isTall ? "tall" : tools.length === 2 ? "wide" : "small"
                  }
                  className={cn(
                    isTall && "col-span-2 lg:row-span-2",
                    tools.length === 2 && "max-sm:col-span-2"
                  )}
                />
              )
            })}
          </div>
        </section>
      ))}
    </>
  )
}
