import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"

import { cn } from "@/lib/utils"
import { HOME_VARIANTS, type HomeVariant } from "@/components/home/variants"

/**
 * The home page designs side by side, to choose from. To choose one, name it
 * in app/page.tsx; then delete this folder and what the others alone use.
 */
export const metadata: Metadata = {
  title: "Home page designs",
  robots: { index: false },
}

export const dynamicParams = false
export const generateStaticParams = () =>
  Object.keys(HOME_VARIANTS).map((variant) => ({ variant }))

export default async function HomePreview({
  params,
}: {
  params: Promise<{ variant: string }>
}) {
  const { variant } = await params
  if (!(variant in HOME_VARIANTS)) notFound()
  const { Component } = HOME_VARIANTS[variant as HomeVariant]

  return (
    <>
      <Component />
      <nav
        aria-label="Home page designs"
        className="map-surface fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 gap-1 rounded-full border p-1 text-sm shadow-lg"
      >
        {Object.entries(HOME_VARIANTS).map(([id, { name }]) => (
          <Link
            key={id}
            href={`/preview/home/${id}`}
            aria-current={id === variant ? "page" : undefined}
            className={cn(
              "rounded-full px-4 py-1.5 whitespace-nowrap",
              id === variant && "bg-control-selected font-semibold shadow-sm"
            )}
          >
            {name}
          </Link>
        ))}
      </nav>
    </>
  )
}
