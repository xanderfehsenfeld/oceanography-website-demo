"use client"

import * as React from "react"
import * as SliderPrimitive from "@radix-ui/react-slider"

import { cn } from "@/lib/utils"

/**
 * The site's one slider. It draws a thumb for each entry in `value`, so two
 * values make a range. `thumbs` gives each thumb its own props, such as an
 * `aria-label` and `aria-valuetext` (a range needs one label per thumb).
 */
function Slider({
  className,
  thumbs,
  ...props
}: React.ComponentProps<typeof SliderPrimitive.Root> & {
  thumbs?: React.ComponentProps<typeof SliderPrimitive.Thumb>[]
}) {
  const values = props.value ?? props.defaultValue ?? [props.min ?? 0]

  return (
    <SliderPrimitive.Root
      data-slot="slider"
      className={cn(
        "relative flex h-[30px] w-full cursor-pointer touch-none items-center rounded-full bg-background select-none data-[disabled]:cursor-default data-[disabled]:opacity-50",
        className
      )}
      {...props}
    >
      <SliderPrimitive.Track className="relative h-2.5 grow overflow-hidden rounded-full bg-foreground/7 inset-ring inset-ring-foreground/15">
        <SliderPrimitive.Range className="absolute h-full rounded-full bg-control-accent" />
      </SliderPrimitive.Track>
      {values.map((_, i) => (
        <SliderPrimitive.Thumb
          key={i}
          // White in both themes and on the map panels, like a physical knob
          className="block size-[35px] cursor-grab rounded-full bg-white ring-1 ring-black/20 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-control-accent active:cursor-grabbing"
          {...thumbs?.[i]}
        />
      ))}
    </SliderPrimitive.Root>
  )
}

export { Slider }
