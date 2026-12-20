import { SetMetadata } from "@/providers/metadata"

import { Settings } from "@/types/settings"
import { Sidebar } from "@/components/sidebar"
import ClientSideFeedback from "@/components/toc/client-side-feedback"

export default async function InteractiveLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <div className="flex items-start gap-10 pt-5">
      <Sidebar />
      <SetMetadata lastEdited={undefined} />
      {/* No side column here, unlike the articles: the maps get the width.
          The link to the source sits under the page instead. */}
      <div className="min-w-0 flex-1 md:flex-6">
        <div className="flex items-start gap-10">{children} </div>
        {Settings.feedback && (
          <div className="mt-6 flex justify-end border-t pt-4">
            <ClientSideFeedback />
          </div>
        )}
      </div>

    </div>
  )
}
