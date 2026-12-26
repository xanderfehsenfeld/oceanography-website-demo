"use client"

import { LuSettings } from "react-icons/lu"

import type { UnitSystem } from "@/lib/units"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { ConsentSetting } from "@/components/analytics/consent-setting"

import { setUnitSystem, useUnitSystem } from "./unit-system"

/** The navbar's settings button and the panel it opens */
export function SettingsPanel() {
  const system = useUnitSystem()
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button
          variant="outline"
          size="icon"
          className="h-9 w-9 cursor-pointer"
          title="Settings"
          aria-label="Settings"
        >
          <LuSettings className="h-[1.1rem] w-[1.1rem]" />
        </Button>
      </SheetTrigger>
      <SheetContent className="max-w-sm">
        <SheetHeader>
          <SheetTitle>Settings</SheetTitle>
          <SheetDescription>Kept in this browser.</SheetDescription>
        </SheetHeader>
        <div className="space-y-2 px-4">
          <h3 id="units-label" className="text-sm font-medium">
            Units
          </h3>
          <ToggleGroup
            size="lg"
            className="grid w-full min-w-0"
            aria-labelledby="units-label"
            aria-describedby="units-hint"
            value={system}
            onValueChange={(value) => setUnitSystem(value as UnitSystem)}
          >
            <ToggleGroupItem value="metric">Metric</ToggleGroupItem>
            <ToggleGroupItem value="imperial">Imperial</ToggleGroupItem>
          </ToggleGroup>
          <p id="units-hint" className="text-sm text-muted-foreground">
            {system === "imperial"
              ? "Temperatures in °F, depths and heights in feet, distances in miles."
              : "Temperatures in °C, depths and heights in metres, distances in kilometres."}
          </p>
        </div>
        <div className="px-4">
          <ConsentSetting />
        </div>
      </SheetContent>
    </Sheet>
  )
}
