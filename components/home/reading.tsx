import Image from "next/image"
import Link from "next/link"
import { READING } from "@/settings/home"

import { searchMeta } from "@/app/search-meta"

/** The articles: a list for each section, with its icon */
export function Reading() {
  return (
    <div className="grid gap-x-10 gap-y-10 md:grid-cols-3">
      {READING.map(({ title, icon: Icon, links }) => (
        <section key={title}>
          <h2 className="mb-3 flex items-center gap-3 font-chart text-2xl">
            <Icon aria-hidden className="size-6 text-home-accent" />
            {title}
          </h2>
          <ul className="divide-y border-y">
            {links.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className="flex items-center gap-3 py-3 underline-offset-4 hover:underline"
                >
                  <link.icon
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  {link.title}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

const external = {
  target: "_blank",
  rel: "noopener noreferrer",
  className: "underline underline-offset-4",
}

/** The original home page's words on LiveOcean, which this site shows */
export function AboutProject() {
  return (
    <section aria-labelledby="home-about" className="border-t pt-10">
      <h2 id="home-about" className="mb-3 font-chart text-2xl">
        LiveOcean
      </h2>
      <div className="grid gap-x-12 gap-y-4 md:grid-cols-[1fr_1fr_auto]">
        <div className="space-y-3 text-sm leading-relaxed">
          <p className="font-semibold">{searchMeta.description}</p>
          <p>
            LiveOcean is an ongoing project of the UW Coastal Modeling Group:{" "}
            <a href="https://faculty.washington.edu/pmacc/" {...external}>
              Dr. Parker MacCready
            </a>{" "}
            (UW Oceanography, lead),{" "}
            <a
              href="https://samanthasiedlecki.wixsite.com/coastalbiogeodynlab"
              {...external}
            >
              Dr. Samantha Siedlecki
            </a>{" "}
            (U. Connecticut, oxygen and carbon chemistry), Dr. Jilian Xiong (UW
            Oceanography), Dr. Kate Hewett (UW Oceanography), Erin Broatch (UW
            Ocean grad student), Dakota Mascarenas (UW CEE grad student), Aurora
            Leeson (UW CEE grad student), and David Darr (computational
            systems).
          </p>
        </div>
        <div>
          <p className="text-sm leading-relaxed">
            The model output presented here is part of ongoing research into the
            realistic simulation of ocean biology and chemistry. This is an
            experimental product and intended for research use only. Our goal in
            making it publicly available is to facilitate communication between
            resource users, managers, and scientists, and to improve the quality
            and utility of the forecasts. Any use of these forecasts is done at
            the risk of the user.
          </p>
          <p className="mt-3 text-sm">
            Questions or comments? Please email Parker MacCready:{" "}
            <a
              href="mailto:pmacc@uw.edu"
              className="underline underline-offset-4"
            >
              pmacc@uw.edu
            </a>
          </p>
        </div>
        <Image
          width={200}
          height={60}
          src="/images/WOAC_logo.png"
          alt="Washington Ocean Acidification Center"
          className="h-auto w-44 self-start"
        />
      </div>
    </section>
  )
}
