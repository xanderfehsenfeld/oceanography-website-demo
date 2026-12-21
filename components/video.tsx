"use client"

import * as React from "react"
import { useEffect, useRef, useState } from "react"

import { usePlayback } from "@/app/interactive/drifters/usePlayback"

import TimeControls from "./map/time-controls"

const durationMultiplier = 100

function Video({
  src,
}: React.ComponentProps<"video"> & { width: number; height: number }) {
  const [playbackSpeed, setPlaybackSpeed] = useState(0)

  const videoRef = useRef<HTMLVideoElement>(null)

  const didAutoPlay = useRef(false)

  const [duration, setDuration] = useState(0)

  const isLoading = duration === 0

  const [sliderValue, setSliderValue] = usePlayback(
    (playbackSpeed / 20) * durationMultiplier,
    duration * durationMultiplier
  )

  // The metadata may have loaded before React was listening for it
  useEffect(() => {
    if (videoRef.current?.duration) setDuration(videoRef.current.duration)
  }, [])

  useEffect(() => {
    const video = videoRef.current
    if (playbackSpeed) video?.play()
    else video?.pause()
  }, [playbackSpeed])

  const seek = (time: number) => {
    if (videoRef.current) videoRef.current.currentTime = time
  }

  return (
    <div className="flex flex-col gap-4">
      <video
        onPointerOver={() => {
          const video = videoRef.current

          if (!didAutoPlay.current && !playbackSpeed) {
            didAutoPlay.current = true

            video?.play()

            setPlaybackSpeed(1)
          }
        }}
        muted
        preload="metadata"
        className="not-prose max-h-[70vh] w-full cursor-pointer"
        ref={videoRef}
        onClick={() => {
          setPlaybackSpeed(playbackSpeed ? 0 : 1)
        }}
        loop
        onLoadedMetadata={(e) => {
          setDuration(e.currentTarget.duration)
          setPlaybackSpeed(1)
        }}
        src={src}
      />
      <TimeControls
        speeds={2}
        playbackSpeed={playbackSpeed}
        isLoading={isLoading}
        value={sliderValue}
        onPlaybackChange={(playbackSpeed) => {
          didAutoPlay.current = true
          setPlaybackSpeed(playbackSpeed)
        }}
        maxSliderValue={duration * durationMultiplier}
        onSliderChange={(v) => {
          didAutoPlay.current = true
          setPlaybackSpeed(0)
          setSliderValue(v)
          seek(v / durationMultiplier)
        }}
      />
    </div>
  )
}

export { Video }
