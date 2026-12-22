import { TrackBuffer } from "../../fetchData"

export type TimesResponse = TimesData[]

export interface TimesData {
  t: string[]
}

export interface IMapDataProps {
  /** Pacific time at each frame, to read */
  times: string[]
  /** The same, UTC ms */
  moments: number[]
  tracks: TrackBuffer
}

export interface IDataFileNames {
  tracks: string
  times: string
}
