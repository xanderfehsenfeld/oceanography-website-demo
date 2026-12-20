"use client"

import * as React from "react"
import * as ToggleGroupPrimitive from "@radix-ui/react-toggle-group"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const toggleGroupItemVariants = cva(
  [
    "relative m-px inline-flex cursor-pointer items-center justify-center whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-control-accent disabled:pointer-events-none disabled:opacity-50 data-[state=off]:hover:bg-foreground/5 data-[state=on]:bg-control-selected data-[state=on]:font-medium data-[state=on]:ring-1 data-[state=on]:ring-foreground/10 [&_svg]:pointer-events-none [&_svg]:shrink-0",
    // A hairline between two neighbours when neither is the selected one
    "not-first:before:absolute not-first:before:inset-y-[3px] not-first:before:-left-[1.5px] not-first:before:w-px not-first:before:bg-foreground/10 data-[state=on]:before:hidden [[data-state=on]+&]:before:hidden",
  ],
  {
    variants: {
      size: {
        sm: "h-[22px] rounded-[3px] px-[11px] text-xs",
        lg: "h-[38px] rounded-[5px] px-[15px] text-base",
      },
    },
    defaultVariants: { size: "sm" },
  }
)

const ToggleGroupSize =
  React.createContext<VariantProps<typeof toggleGroupItemVariants>["size"]>(
    "sm"
  )

/**
 * A segmented control: one choice out of a few, and always one of them (a
 * click on the selected item does not clear it). Items share the width.
 */
function ToggleGroup({
  className,
  size = "sm",
  onValueChange,
  children,
  ...props
}: Omit<ToggleGroupPrimitive.ToggleGroupSingleProps, "type" | "defaultValue"> &
  VariantProps<typeof toggleGroupItemVariants>) {
  return (
    <ToggleGroupPrimitive.Root
      type="single"
      data-slot="toggle-group"
      onValueChange={(value) => {
        if (value) onValueChange?.(value)
      }}
      className={cn(
        "inline-grid min-w-max auto-cols-fr grid-flow-col bg-foreground/7 text-foreground",
        size === "lg" ? "rounded-sm" : "rounded",
        className
      )}
      {...props}
    >
      <ToggleGroupSize value={size}>{children}</ToggleGroupSize>
    </ToggleGroupPrimitive.Root>
  )
}

function ToggleGroupItem({
  className,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Item>) {
  const size = React.use(ToggleGroupSize)
  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      className={cn(toggleGroupItemVariants({ size }), className)}
      {...props}
    />
  )
}

export { ToggleGroup, ToggleGroupItem }
