import { SetMetadata } from "@/providers/metadata"

export default async function InteractiveLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <>
      <SetMetadata lastEdited={undefined} />
      {/* No side column here, unlike the articles: the maps get the width.
          The link to the source sits in the site footer instead. */}
      <div className="flex items-start gap-10">{children} </div>
    </>
  )
}
