import { TrackBuffer } from "../../fetchData"

export type TimesResponse = TimesData[]

export interface TimesData {
  t: string[]
}

export interface IMapDataProps {
  times: string[]
  tracks: TrackBuffer
}

export interface IDataFileNames {
  tracks: string
  times: string
}
