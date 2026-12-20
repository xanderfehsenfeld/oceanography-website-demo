import { FaFastForward, FaPause, FaPlay } from "react-icons/fa"

import { SegmentedControl, Skeleton } from "@radix-ui/themes"

import { Slider } from "@/components/ui/slider"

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
        <SegmentedControl.Root
          className="cursor-pointer"
          defaultValue="1"
          value={playbackSpeed.toString()}
          size={"3"}
        >
          <SegmentedControl.Item
            className="h-9 w-9 cursor-pointer"
            onClick={() => onPlaybackChange(0)}
            value="0"
            aria-label="Pause"
          >
            <FaPause />{" "}
          </SegmentedControl.Item>
          <SegmentedControl.Item
            className="h-9 w-9 cursor-pointer"
            onClick={() => {
              onPlaybackChange(1)
            }}
            value="1"
            aria-label="Play"
          >
            <FaPlay />
          </SegmentedControl.Item>
          {speeds === 3 && (
            <SegmentedControl.Item
              className="h-9 w-9 cursor-pointer"
              value="2"
              aria-label="Fast-forward"
              onClick={() => {
                onPlaybackChange(2)
              }}
            >
              <FaFastForward />
            </SegmentedControl.Item>
          )}
        </SegmentedControl.Root>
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
