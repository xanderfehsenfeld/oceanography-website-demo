import Link from "next/link"
import { MOVIES, MOVIES_ICON, NANOOS_URL } from "@/settings/home"
import { LuArrowUpRight } from "react-icons/lu"

import { Clip } from "./clip"
import { movieMedia } from "./media"
import { SectionHeading } from "./section-heading"

export function Movies() {
  return (
    <section aria-labelledby="home-movies">
      <SectionHeading
        id="home-movies"
        icon={MOVIES_ICON}
        title="Forecast movies"
      >
        The latest three-day forecast, hour by hour. The pictures here are from
        an earlier run; each page plays the newest one.
      </SectionHeading>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-6">
        {MOVIES.map(({ href, title, region, media, icon: Icon }) => (
          <li key={href}>
            <Link
              href={href}
              data-clip-card
              className="group block rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
            >
              <Clip
                {...movieMedia(media)}
                sizes="(min-width: 1024px) 200px, (min-width: 640px) 33vw, 50vw"
                className="aspect-[4/5] rounded-lg border transition-shadow duration-300 group-hover:shadow-lg"
                // The movies are drawn on white, which glares on a dark page
                imageClassName="dark:brightness-[0.82]"
              />
              <h3 className="mt-2.5 text-sm">
                <span className="block text-muted-foreground">{region}</span>
                <span className="flex items-start gap-1.5 font-semibold underline-offset-4 group-hover:underline">
                  <Icon
                    aria-hidden
                    className="mt-0.5 size-3.5 shrink-0 text-home-accent"
                  />
                  {title}
                </span>
              </h3>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-sm text-muted-foreground">
        For every field at every depth, next to live buoy readings, see{" "}
        <a
          href={NANOOS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4"
        >
          today&apos;s forecast at NANOOS NVS
          <LuArrowUpRight aria-hidden className="size-3.5" />
        </a>
      </p>
    </section>
  )
}
