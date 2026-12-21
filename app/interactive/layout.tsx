import { SetMetadata } from "@/providers/metadata"

import { Settings } from "@/types/settings"
import ClientSideFeedback from "@/components/toc/client-side-feedback"

export default async function InteractiveLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <>
      <SetMetadata lastEdited={undefined} />
      {/* No side column here, unlike the articles: the maps get the width.
          The link to the source sits under the page instead. */}
      <div className="flex items-start gap-10">{children} </div>
      {Settings.feedback && (
        <div className="mt-6 flex justify-end border-t pt-4 md:group-has-[[data-map-frame]]/page:mt-0 md:group-has-[[data-map-frame]]/page:px-8 md:group-has-[[data-map-frame]]/page:pb-4">
          <ClientSideFeedback />
        </div>
      )}
    </>
  )
}
