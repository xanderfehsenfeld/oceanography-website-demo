"use client"

import * as React from "react"
import * as SelectPrimitive from "@radix-ui/react-select"
import { LuCheck, LuChevronDown } from "react-icons/lu"

import { cn } from "@/lib/utils"

const Select = SelectPrimitive.Root

function SelectTrigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger>) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      className={cn(
        "inline-flex h-6 items-center justify-between gap-1 rounded-[3px] bg-background/85 px-2 text-xs whitespace-nowrap inset-ring inset-ring-foreground/25 outline-none focus-visible:ring-2 focus-visible:ring-control-accent disabled:opacity-50",
        className
      )}
      {...props}
    >
      {/* Shows the selected item's text unless the caller passes its own */}
      {children ?? <SelectPrimitive.Value />}
      <SelectPrimitive.Icon asChild>
        <LuChevronDown className="size-2.5 stroke-[3] opacity-90" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  )
}

const subscribeToFullscreen = (onChange: () => void) => {
  document.addEventListener("fullscreenchange", onChange)
  return () => document.removeEventListener("fullscreenchange", onChange)
}

function SelectContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content>) {
  // In fullscreen (a map with a select in its panel) only the fullscreen
  // element's subtree is displayed, so the list has to go inside it
  const fullscreenElement = React.useSyncExternalStore(
    subscribeToFullscreen,
    () => document.fullscreenElement,
    () => null
  )
  return (
    <SelectPrimitive.Portal container={fullscreenElement ?? undefined}>
      <SelectPrimitive.Content
        data-slot="select-content"
        className={cn(
          "z-50 overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md",
          className
        )}
        {...props}
      >
        <SelectPrimitive.Viewport className="p-1">
          {children}
        </SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  )
}

function SelectItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "relative flex h-6 cursor-default items-center rounded-[3px] pr-5 pl-5 text-xs outline-none select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-control-accent data-[highlighted]:text-white",
        className
      )}
      {...props}
    >
      <SelectPrimitive.ItemIndicator className="absolute left-1 inline-flex w-3 items-center justify-center">
        <LuCheck className="size-3" />
      </SelectPrimitive.ItemIndicator>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  )
}

export { Select, SelectContent, SelectItem, SelectTrigger }
