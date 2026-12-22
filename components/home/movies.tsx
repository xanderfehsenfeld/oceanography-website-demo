import Link from "next/link"
import { MOVIE_SECTIONS, NANOOS_URL } from "@/settings/home"
import { LuArrowUpRight } from "react-icons/lu"

import { Clip } from "./clip"
import { movieMedia } from "./media"
import { SectionHeading } from "./section-heading"

/** The forecast movies, then the submodels' */
export function Movies() {
  return (
    <div className="space-y-12">
      {MOVIE_SECTIONS.map(({ id, title, icon, links }, i) => (
        <section key={id} aria-labelledby={`home-${id}`}>
          <SectionHeading id={`home-${id}`} icon={icon} title={title}>
            {/* The pictures are kept with the site; the pages play today's */}
            {i === 0 &&
              "The pictures here are from an earlier forecast; each page plays the latest one, as a map you can point at and scrub through."}
          </SectionHeading>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-4 lg:grid-cols-7">
            {links.map(({ href, title, media, icon: Icon }) => (
              <li key={href}>
                <Link
                  href={href}
                  data-clip-card
                  className="group block rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
                >
                  <Clip
                    {...movieMedia(media)}
                    sizes="(min-width: 1024px) 180px, (min-width: 640px) 25vw, 50vw"
                    className="aspect-[4/5] rounded-lg border transition-shadow duration-300 group-hover:shadow-lg"
                    // The movies are drawn on white, which glares on a dark page
                    imageClassName="dark:brightness-[0.82]"
                  />
                  <h3 className="mt-2.5 flex items-start gap-1.5 text-sm font-semibold underline-offset-4 group-hover:underline">
                    <Icon
                      aria-hidden
                      className="mt-0.5 size-3.5 shrink-0 text-home-accent"
                    />
                    {title}
                  </h3>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="text-sm">
        <span className="font-semibold">
          See Today&apos;s Forecast at NANOOS:
        </span>{" "}
        <a
          href={NANOOS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 underline underline-offset-4"
        >
          NANOOS NVS
          <LuArrowUpRight aria-hidden className="size-3.5" />
        </a>
      </p>
    </div>
  )
}
