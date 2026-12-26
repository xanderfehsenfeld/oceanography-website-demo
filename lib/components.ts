import Pre from "@/components/ui/pre"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Card, CardGrid } from "@/components/markdown/card"
import { FileTree } from "@/components/markdown/filetree"
import { File, Folder } from "@/components/markdown/filetree/component"
import RoutedLink from "@/components/markdown/link"
import Mermaid from "@/components/markdown/mermaid"
import Note from "@/components/markdown/note"
import { Step, StepItem } from "@/components/markdown/step"
import { Video } from "@/components/video"
import BasinsFigure from "@/components/map/basins-figure"
import TerrainFigure from "@/components/map/terrain-figure"
import ForecastMovie from "@/components/forecast-movie/ForecastMovie"

import Script from 'next/script'
import Image from "next/image"
import { HorizontalLayout } from "@/components/ui/horizontal-layout"





export const components = {
  a: RoutedLink,
  BasinsFigure,
  Card,
  CardGrid,
  FileTree,
  Folder,
  ForecastMovie,
  File,
  Mermaid,
  Note,
  pre: Pre,
  Step,
  StepItem,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TerrainFigure,
  Video,
  Script,
  Image,
  HorizontalLayout
}
