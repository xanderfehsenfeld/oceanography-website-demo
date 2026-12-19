import { Dispatch, SetStateAction, useEffect, useState } from "react"

const BASE_FRAME_MS = 50

export const usePlayback = (
  playbackSpeed: number,
  maxSliderValue: number,
  speedMultiplier = 1
) => {
  const [sliderValue, setSliderValue] = useState(0)

  useEffect(() => {
    if (playbackSpeed === 0) return

    const start = Date.now()
    const frameLength = BASE_FRAME_MS / (playbackSpeed * speedMultiplier)
    const initialFrame = sliderValue
    let raf = 0

    const setNextFrame = () => {
      const elapsed = Date.now() - start
      const frameNumber = Math.floor(elapsed / frameLength) + initialFrame
      setSliderValue(frameNumber % maxSliderValue)
      raf = requestAnimationFrame(setNextFrame)
    }
    raf = requestAnimationFrame(setNextFrame)

    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playbackSpeed])

  return [sliderValue, setSliderValue] as [
    number,
    Dispatch<SetStateAction<number>>,
  ]
}
