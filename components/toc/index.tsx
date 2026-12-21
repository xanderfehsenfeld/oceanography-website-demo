import { Settings } from "@/types/settings"
import { TableAnchor, TableAnchorProps } from "@/components/toc/anchor"
import { BackToTop } from "@/components/toc/backtotop"
import Feedback from "@/components/toc/feedback"

interface TableProps {
  tocs: TableAnchorProps
  pathName: string
  frontmatter: { title: string }
  lastUpdated?: Date
}

export function TableOfContents({ tocs, pathName, frontmatter }: TableProps) {
  return (
    <>
      {Settings.rightbar && (
        // The window less the navbar and the space above the article, so that
        // it does not make a short page longer
        <aside
          className="toc sticky top-16 hidden h-[calc(100vh-5.25rem)] min-w-[230px] flex-1 gap-3 xl:flex xl:flex-col"
          aria-label="Table of contents"
        >
          {Settings.toc && <TableAnchor tocs={tocs.tocs} />}
          {Settings.feedback && (
            <Feedback slug={pathName} title={frontmatter.title} />
          )}
          {Settings.totop && <BackToTop />}
        </aside>
      )}
    </>
  )
}
