import { LuAlignLeft } from "react-icons/lu"

import { Button } from "@/components/ui/button"
import { DialogTitle } from "@/components/ui/dialog"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTrigger,
} from "@/components/ui/sheet"
import { Logo } from "@/components/navigation/logo"
import { NavMenu } from "@/components/navigation/navbar"
import { PageMenu } from "@/components/sidebar/pagemenu"

export function Sidebar() {
  return (
    // The same place and width on every page, so that the menu stands still
    // when the page beside it changes. Beside a map that fills the window it
    // makes up for the margin (`px-8`) that the page then lacks.
    <aside
      className="sticky top-16 hidden h-[calc(100vh-4rem)] w-[230px] flex-none flex-col md:flex md:group-has-[[data-map-frame]]/page:w-[262px] md:group-has-[[data-map-frame]]/page:pl-8"
      aria-label="Page navigation"
    >
      <ScrollArea className="min-h-0 flex-1">
        <div className="pt-5">
          <PageMenu />
        </div>
      </ScrollArea>
    </aside>
  )
}

export function SheetLeft() {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="flex cursor-pointer md:hidden"
        >
          <LuAlignLeft className="size-6!" />
        </Button>
      </SheetTrigger>
      <SheetContent className="flex h-full flex-col gap-0 px-0" side="left">
        <DialogTitle className="sr-only">Menu</DialogTitle>
        <SheetHeader>
          <SheetClose asChild>
            <Logo />
          </SheetClose>
        </SheetHeader>
        <ScrollArea className="flex h-full flex-col overflow-y-auto">
          <div className="mx-0 mt-3 flex flex-col gap-2.5 px-5">
            <NavMenu isSheet />
            <Separator className="my-2" />
            <PageMenu isSheet />
          </div>
        </ScrollArea>
      </SheetContent>
    </Sheet>
  )
}
