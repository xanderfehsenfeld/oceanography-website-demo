import { FaFastForward, FaPause, FaPlay } from "react-icons/fa"

import { Skeleton } from "@/components/ui/skeleton"
import { Slider } from "@/components/ui/slider"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"

const TimeControls = ({
  onPlaybackChange,
  playbackSpeed,
  onSliderChange,
  value,
  speeds = 3,
  maxSliderValue,
  isLoading,
}: {
  onPlaybackChange: (playbackSpeed: number) => void
  playbackSpeed: number
  onSliderChange: (value: number) => void
  value: number
  maxSliderValue: number
  isLoading: boolean
  speeds?: 2 | 3
}) => {
  return (
    <div
      className="flex w-full flex-col-reverse gap-4 lg:flex-row lg:items-center"
      onPointerMove={(e) => {
        e.stopPropagation()
      }}
    >
      <Skeleton loading={isLoading}>
        <ToggleGroup
          size="lg"
          aria-label="Playback"
          value={playbackSpeed.toString()}
          onValueChange={(v) => onPlaybackChange(Number(v))}
        >
          <ToggleGroupItem value="0" aria-label="Pause">
            <FaPause />
          </ToggleGroupItem>
          <ToggleGroupItem value="1" aria-label="Play">
            <FaPlay />
          </ToggleGroupItem>
          {speeds === 3 && (
            <ToggleGroupItem value="2" aria-label="Fast-forward">
              <FaFastForward />
            </ToggleGroupItem>
          )}
        </ToggleGroup>
      </Skeleton>
      <Skeleton loading={isLoading}>
        <Slider
          onValueChange={([v]) => onSliderChange(v)}
          value={[value]}
          min={0}
          max={maxSliderValue}
          thumbs={[{ "aria-label": "Time" }]}
        />
      </Skeleton>
    </div>
  )
}

export default TimeControls
