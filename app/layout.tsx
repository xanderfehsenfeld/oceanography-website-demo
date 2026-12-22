import type { Metadata } from "next"
import { Gelasio, Inter } from "next/font/google"
import { Providers } from "@/providers"
import { GoogleTagManager } from "@next/third-parties/google"

import { Settings } from "@/types/settings"
import { Footer } from "@/components/navigation/footer"
import { Navbar } from "@/components/navigation/navbar"
import { SidebarFrame } from "@/components/sidebar/frame"

import "@/styles/globals.css"

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
})

// The home page's titles: like Georgia, which letters the maps
const gelasio = Gelasio({
  variable: "--font-gelasio",
  subsets: ["latin"],
})

const baseUrl = Settings.metadataBase

export const metadata: Metadata = {
  title: Settings.title,
  metadataBase: new URL(baseUrl),
  description: Settings.description,
  keywords: Settings.keywords,
  openGraph: {
    type: Settings.openGraph.type,
    url: baseUrl,
    title: Settings.openGraph.title,
    description: Settings.openGraph.description,
    siteName: Settings.openGraph.siteName,
    images: Settings.openGraph.images.map((image) => ({
      ...image,
      url: `${baseUrl}${image.url}`,
    })),
  },

  publisher: Settings.name,
  alternates: {
    canonical: baseUrl,
  },
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      {Settings.gtmconnected && <GoogleTagManager gtmId={Settings.gtm} />}
      <body className={`${inter.variable} ${gelasio.variable} font-regular`}>
        <Providers>
          <Navbar />
          <main className="h-auto px-5 sm:px-8 has-[[data-full-width]]:px-0 md:has-[[data-map-frame]]:px-0">
            <SidebarFrame>{children}</SidebarFrame>
          </main>
          <Footer />
        </Providers>
      </body>
    </html>
  )
}
