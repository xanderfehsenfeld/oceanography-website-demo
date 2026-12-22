/**
 * Makes the home page's pictures and clips from the site itself:
 *
 *   pnpm run dev                       # in another terminal
 *   pnpm run home:media                # everything (about 15 minutes)
 *   pnpm run home:media currents hero  # only these
 *   pnpm run home:media --theme dark --url http://localhost:3001
 *
 * The names are the ids in recipes.ts, or a whole group: `tools`, `movies`,
 * `hero`, `year`. Everything lands in public/home/, which is in git.
 *
 * Needs ffmpeg on the PATH, Playwright's Chromium
 * (`pnpm exec playwright install chromium`) and a real GPU: the maps are too
 * heavy for software rendering.
 */
import { execFileSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { parseArgs } from "node:util"

import { chromium, type Browser, type Page } from "playwright"

import { homographyOf } from "./camera"
import {
  HERO,
  MOVIE_CLIPS,
  showDate,
  showVariable,
  THEMES,
  TOOL_CLIPS,
  YEAR_CAMERA,
  YEAR_CHAPTERS,
  type Camera,
  type Theme,
  type ToolClip,
} from "./recipes"

const { values: options, positionals: wanted } = parseArgs({
  allowPositionals: true,
  options: {
    url: { type: "string", default: "http://localhost:3000" },
    theme: { type: "string" },
  },
})
const themes = THEMES.filter((t) => !options.theme || t === options.theme)
const isWanted = (group: string, id: string) =>
  !wanted.length || wanted.includes(group) || wanted.includes(id)

const OUT = path.join(process.cwd(), "public/home")

// Filmed at twice the size of the clip, so its lines come out smooth
const FILM = { width: 1280, height: 800 }
const CLIP_WIDTH = 640
const CLIP_FPS = 24
const CLIP_SECONDS = 5
/** The end of a clip fades into its start, so that it loops without a jump */
const LOOP_FADE = 0.6

/** Everything but the picture goes; the picture fills the window */
const ONLY_THE_MAP = `
  nav, footer, aside, nextjs-portal { display: none !important }
  #map { position: fixed !important; inset: 0 !important; z-index: 9999 !important;
    width: 100vw !important; height: 100vh !important; max-height: none !important }
  /* the first child is the canvas, the others lie on it */
  #map > *:not(:first-child) { visibility: hidden !important }
  #map > *:not(:first-child) * { visibility: hidden !important }
`
const onlyElement = (selector: string) => `
  nav, footer, aside, nextjs-portal { display: none !important }
  ${selector} { outline: 0 !important }
`

const ffmpeg = (...args: string[]) =>
  execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { stdio: "inherit" })

const webp = (from: string, to: string, filter: string, quality = 80) =>
  ffmpeg(
    "-i",
    from,
    "-vf",
    filter,
    "-c:v",
    "libwebp",
    "-quality",
    `${quality}`,
    to
  )

const inTempDir = async (work: (dir: string) => Promise<void>) => {
  const dir = mkdtempSync(path.join(tmpdir(), "home-media-"))
  try {
    await work(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const report = (file: string) =>
  console.log(
    `  ${path.relative(process.cwd(), file)}  ${Math.round(statSync(file).size / 1024)} KB`
  )

const mapUrl = (
  pathname: string,
  camera?: Camera,
  query: Record<string, string> = {}
) => {
  const url = new URL(pathname, options.url)
  for (const [key, value] of Object.entries(query))
    url.searchParams.set(key, value)
  for (const [key, value] of Object.entries(camera ?? {}))
    url.searchParams.set(key, String(value))
  return url.href
}

async function openPage(
  browser: Browser,
  theme: Theme,
  size: { width: number; height: number },
  { names = false }: { names?: boolean } = {}
) {
  const page = await browser.newPage({
    viewport: size,
    // A small window is filmed at the same size as the others
    deviceScaleFactor: Math.max(1, FILM.width / size.width),
    colorScheme: theme,
  })
  await page.addInitScript(
    ([theme, names]) => {
      localStorage.setItem("theme", theme)
      if (names === "off") sessionStorage.setItem("map:place-names", "off")
    },
    [theme, names ? "on" : "off"] as const
  )
  return page
}

const wait = (page: Page, seconds: number) =>
  page.waitForTimeout(seconds * 1000)

/** Films the window, by what Chromium shows, and writes the frames as a clip */
async function film(
  page: Page,
  seconds: number,
  dir: string,
  during?: (page: Page) => Promise<void>
) {
  const frames: { file: string; at: number }[] = []
  let isFilming = true
  const session = await page.context().newCDPSession(page)
  session.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    // One more may arrive after the end
    if (!isFilming) return
    const file = path.join(dir, `${String(frames.length).padStart(5, "0")}.jpg`)
    writeFileSync(file, Buffer.from(data, "base64"))
    frames.push({ file, at: metadata.timestamp ?? 0 })
    session.send("Page.screencastFrameAck", { sessionId }).catch(() => null)
  })
  await session.send("Page.startScreencast", {
    format: "jpeg",
    quality: 95,
    maxWidth: FILM.width,
    maxHeight: FILM.height,
  })
  await Promise.all([wait(page, seconds), during?.(page)])
  isFilming = false
  await session.send("Page.stopScreencast")
  if (frames.length < 2)
    throw new Error("Nothing moved: no frames were filmed.")

  // Each frame is shown for as long as it was on the screen
  const list = path.join(dir, "frames.txt")
  writeFileSync(
    list,
    frames
      .map(({ file, at }, i) => {
        const next = frames[i + 1]?.at ?? at + 1 / CLIP_FPS
        return `file '${file}'\nduration ${Math.max(0.001, next - at)}`
      })
      .join("\n")
  )
  return list
}

/** `input` as a looping clip: H.264, which every browser plays */
function encodeLoop(
  input: string[],
  filter: string,
  seconds: number,
  out: string
) {
  const length = seconds - LOOP_FADE
  ffmpeg(
    ...input,
    "-filter_complex",
    `[0:v]${filter},fps=${CLIP_FPS},trim=0:${seconds},setpts=PTS-STARTPTS,split[a][b];` +
      `[a]trim=${LOOP_FADE}:${seconds},setpts=PTS-STARTPTS,fps=${CLIP_FPS}[body];` +
      `[b]trim=0:${LOOP_FADE},setpts=PTS-STARTPTS,fps=${CLIP_FPS}[head];` +
      `[body][head]xfade=transition=fade:duration=${LOOP_FADE - 0.05}:offset=${length - LOOP_FADE}[v]`,
    "-map",
    "[v]",
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    "veryslow",
    "-crf",
    "29",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    out
  )
}

async function toolClip(browser: Browser, clip: ToolClip, theme: Theme) {
  const out = path.join(OUT, theme)
  mkdirSync(out, { recursive: true })
  const page = await openPage(browser, theme, clip.window ?? FILM)
  try {
    await page.goto(mapUrl(clip.path, clip.camera, clip.query), {
      waitUntil: "domcontentloaded",
      timeout: 120_000,
    })
    const target = page.locator(clip.element ?? "#map canvas").first()
    await target.waitFor({ timeout: 60_000 })
    if (clip.element) {
      await page.addStyleTag({ content: onlyElement(clip.element) })
      // What is around it, up to the window, hidden under the page's colour
      await target.evaluate((element) => {
        document.documentElement.style.overflow = "hidden"
        Object.assign((element as HTMLElement).style, {
          position: "fixed",
          inset: "0",
          zIndex: "9999",
          width: "100vw",
          height: "100vh",
          background: "var(--page)",
        })
      })
    } else await page.addStyleTag({ content: ONLY_THE_MAP })
    if (clip.flat) await page.getByTitle(/2D/).first().dispatchEvent("click")
    await wait(page, clip.settle ?? 12)
    await clip.prepare?.(page)
    await wait(page, 0.5)

    const still = clip.seconds === 1
    await inTempDir(async (dir) => {
      const shot = path.join(dir, "poster.png")
      if (still) {
        await page.screenshot({ path: shot })
      } else {
        const seconds = clip.seconds ?? CLIP_SECONDS
        const list = await film(page, seconds + 0.4, dir, clip.during)
        const file = path.join(out, `${clip.id}.mp4`)
        encodeLoop(
          ["-f", "concat", "-safe", "0", "-i", list],
          `scale=${CLIP_WIDTH}:-2:flags=lanczos`,
          seconds,
          file
        )
        report(file)
        ffmpeg(
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          list,
          // after the input: exact, where seeking in the frames is not
          "-ss",
          `${clip.poster ?? 1.5}`,
          "-frames:v",
          "1",
          shot
        )
      }
      const poster = path.join(out, `${clip.id}.webp`)
      webp(shot, poster, `scale=${CLIP_WIDTH * 1.5}:-2:flags=lanczos`, 78)
      report(poster)
    })
  } finally {
    await page.close()
  }
}

/** The same in both themes: the movies are drawn on white */
function movieClips() {
  const out = path.join(OUT, "movies")
  mkdirSync(out, { recursive: true })
  for (const { id, file, crop } of MOVIE_CLIPS) {
    if (!isWanted("movies", id)) continue
    console.log(`movie ${id}`)
    const movie = path.join(process.cwd(), "public/videos", `${file}.mp4`)
    const filter = `crop=${crop},scale=400:500:flags=lanczos`
    const clip = path.join(out, `${id}.mp4`)
    // One hour a frame, as in the movie, at its own 8 frames a second
    ffmpeg(
      "-i",
      movie,
      "-vf",
      filter,
      "-an",
      "-c:v",
      "libx264",
      "-preset",
      "veryslow",
      "-crf",
      "30",
      "-maxrate",
      "350k",
      "-bufsize",
      "700k",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      clip
    )
    report(clip)
    const poster = path.join(out, `${id}.webp`)
    ffmpeg(
      "-ss",
      "2",
      "-i",
      movie,
      "-frames:v",
      "1",
      "-vf",
      filter,
      "-c:v",
      "libwebp",
      "-quality",
      "80",
      poster
    )
    report(poster)
  }
}

/** The map under the live drifters, and how to place them on it */
async function hero(browser: Browser, theme: Theme) {
  const { camera, pitch, width, height } = HERO
  const page = await openPage(
    browser,
    theme,
    { width, height },
    { names: true }
  )
  try {
    // The map alone: the home page draws the day's own drifters on it
    await page.route("**/api/forecast/drifters/**", (route) => route.abort())
    await page.goto(mapUrl("/interactive/drifters/pugetsound", camera), {
      waitUntil: "domcontentloaded",
      timeout: 120_000,
    })
    await page.locator("#map canvas").first().waitFor({ timeout: 60_000 })
    await page.addStyleTag({ content: ONLY_THE_MAP })
    await wait(page, 20)
    await inTempDir(async (dir) => {
      const shot = path.join(dir, "hero.png")
      await page.screenshot({ path: shot })
      const file = path.join(OUT, `hero-${theme}.webp`)
      webp(shot, file, "null", 82)
      report(file)
    })
    const file = path.join(OUT, "hero.json")
    const placement = {
      width,
      height,
      matrix: homographyOf({ ...camera, pitch, width, height }),
    }
    writeFileSync(file, JSON.stringify(placement) + "\n")
  } finally {
    await page.close()
  }
}

/** The scroll-driven year: dark only, as the section is dark in both themes */
async function year(browser: Browser) {
  const size = { width: 1600, height: 1000 }
  const out = path.join(OUT, "year")
  mkdirSync(out, { recursive: true })
  for (const chapter of YEAR_CHAPTERS) {
    if (!isWanted("year", chapter.id)) continue
    console.log(`year ${chapter.id}`)
    const page = await openPage(browser, "dark", size)
    const isMonthly = chapter.dates[0].length === 7
    const open = async (query?: Record<string, string>) => {
      await page.goto(mapUrl(chapter.path, YEAR_CAMERA, query), {
        waitUntil: "domcontentloaded",
        timeout: 120_000,
      })
      await page.locator("#map canvas").first().waitFor({ timeout: 60_000 })
      await page.addStyleTag({ content: ONLY_THE_MAP })
      await wait(page, 14)
    }
    try {
      if (chapter.variable) {
        await open()
        await showVariable(page, chapter.variable)
      }
      for (const [i, date] of chapter.dates.entries()) {
        if (isMonthly) await open({ t: date })
        else {
          await showDate(page, date)
          await wait(page, i ? 5 : 9)
        }
        await inTempDir(async (dir) => {
          const shot = path.join(dir, "frame.png")
          await page.screenshot({ path: shot })
          const file = path.join(out, `${chapter.id}-${i}.webp`)
          webp(shot, file, "scale=1440:-2:flags=lanczos", 74)
          report(file)
        })
      }
    } finally {
      await page.close()
    }
  }
}

async function main() {
  movieClips()

  const clips = TOOL_CLIPS.filter(({ id }) => isWanted("tools", id))
  const wantsHero = isWanted("hero", "hero")
  const wantsYear = YEAR_CHAPTERS.some(({ id }) => isWanted("year", id))
  if (!clips.length && !wantsHero && !wantsYear) return

  try {
    await fetch(options.url)
  } catch {
    throw new Error(
      `The site is not running at ${options.url}. Start it with "pnpm run dev".`
    )
  }

  const browser = await chromium.launch({
    channel: "chromium",
    // Not OpenGL: on NVIDIA's Linux driver, map tiles drop out for a frame
    args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=vulkan"],
  })
  const failed: string[] = []
  const attempt = async (name: string, work: () => Promise<void>) => {
    console.log(name)
    try {
      await work()
    } catch (error) {
      console.error(
        `  FAILED: ${error instanceof Error ? error.message : error}`
      )
      failed.push(name)
    }
  }
  try {
    for (const theme of themes) {
      if (wantsHero) await attempt(`hero, ${theme}`, () => hero(browser, theme))
      for (const clip of clips)
        await attempt(`${clip.id}, ${theme}`, () =>
          toolClip(browser, clip, theme)
        )
    }
    if (wantsYear) await attempt("year", () => year(browser))
  } finally {
    await browser.close()
  }

  const total = existsSync(OUT)
    ? readdirSync(OUT, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .reduce(
          (sum, e) => sum + statSync(path.join(e.parentPath, e.name)).size,
          0
        )
    : 0
  console.log(`public/home: ${(total / 1024 / 1024).toFixed(1)} MB`)
  if (failed.length) throw new Error(`Not made: ${failed.join("; ")}`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
