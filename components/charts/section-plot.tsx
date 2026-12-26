"use client"

import { ReactNode, useEffect, useMemo, useRef, useState } from "react"
import { scaleLinear, scalePow } from "d3"

import type { ColorScale } from "@/lib/ocean/colormap"
import { layerAtDepth, nearestIndex } from "@/lib/ocean/sections"
import { shownUnit, ticksIn } from "@/lib/units"
import { useUnitSystem } from "@/components/settings/unit-system"

export interface SectionHover {
  station: number
  /** null when only the column is known (pointer on the map, or over the ground) */
  layer: number | null
}

export interface SectionPlotProps {
  /** distance of each station along the line, km, ascending */
  km: ArrayLike<number>
  /** depth of the sea floor at each station, m */
  seabed: ArrayLike<number>
  /** depth of each layer's centre, stations x layers, layer 0 deepest */
  depths: ArrayLike<number> | null | undefined
  layers: number
  /** one value per station and layer (same layout as `depths`), or null while loading */
  values: Float32Array | null
  scale: ColorScale
  /** The next time step and how far towards it to draw (0..1), for playback */
  valuesNext?: Float32Array | null
  blend?: number
  /**
   * Velocity along the line (same layout as `values`), positive towards the
   * line's end. Water moving the other way faster than `flowThreshold` is
   * hatched and outlined.
   */
  flow?: Float32Array | null
  flowNext?: Float32Array | null
  flowThreshold?: number
  places: { name: string; km: number }[]
  /** Square-root depth axis: gives the top of the water column more room */
  stretch: boolean
  hover: SectionHover | null
  onHover: (hover: SectionHover | null) => void
  /** What is at `hover`, shown in a small card beside it */
  readout?: ReactNode
  height?: number
  label: string
}

const MARGIN = { top: 30, right: 10, bottom: 30, left: 48 }
/** Solid ground: the same in both themes, and not a colour any ramp uses */
const GROUND = "#5d564c"
const GROUND_EDGE = "#2f2b26"
/** In whichever unit the depths are shown in */
const STRETCHED_TICKS = [
  0, 10, 25, 50, 100, 200, 300, 500, 1000, 1500, 2000, 3000, 5000, 7500, 10_000,
]

const VERTEX_SHADER = `#version 300 es
in vec2 a_position; // km along the line, depth in m
in float a_value0;
in float a_value1;
in float a_flow0;
in float a_flow1;
uniform float u_length;
uniform float u_maxDepth;
uniform float u_exponent;
uniform float u_blend;
out float v_value;
out float v_flow;
void main() {
  float y = pow(clamp(a_position.y / u_maxDepth, 0.0, 1.0), u_exponent);
  gl_Position = vec4(a_position.x / u_length * 2.0 - 1.0, 1.0 - 2.0 * y, 0.0, 1.0);
  v_value = mix(a_value0, a_value1, u_blend);
  v_flow = mix(a_flow0, a_flow1, u_blend);
}`

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D u_lut;
uniform vec2 u_domain;
uniform float u_showFlow;
uniform float u_flowThreshold;
uniform float u_pixel; // device pixels per CSS pixel
in float v_value;
in float v_flow;
out vec4 color;
void main() {
  float t = clamp((v_value - u_domain.x) / (u_domain.y - u_domain.x), 0.0, 1.0);
  vec3 c = texture(u_lut, vec2((t * 255.0 + 0.5) / 256.0, 0.5)).rgb;
  if (u_showFlow > 0.5) {
    // positive where the water moves back along the line faster than the threshold
    float back = -v_flow - u_flowThreshold;
    // A white line with a dark one beside it shows on any colour
    if (back > 0.0) {
      float p = mod(gl_FragCoord.x + gl_FragCoord.y, 7.0 * u_pixel);
      if (p < 1.1 * u_pixel) c = vec3(1.0);
      else if (p < 2.0 * u_pixel) c = mix(c, vec3(0.0), 0.4);
    }
    // distance in pixels from the edge of the hatched water
    float d = abs(back) / max(fwidth(back), 1e-9);
    if (d < 0.8 * u_pixel) c = vec3(1.0);
    else if (d < 1.6 * u_pixel) c = mix(c, vec3(0.0), 0.65);
  }
  color = vec4(c, 1.0);
}`

type Attribute = "a_value0" | "a_value1" | "a_flow0" | "a_flow1"

interface Renderer {
  gl: WebGL2RenderingContext
  program: WebGLProgram
  position: WebGLBuffer
  index: WebGLBuffer
  buffers: Record<Attribute, WebGLBuffer>
  /** the array each buffer holds, so the same month isn't uploaded twice */
  held: Record<Attribute, Float32Array | null>
  lut: WebGLTexture
  indexCount: number
}

function compile(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type)!
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
    throw new Error(gl.getShaderInfoLog(shader) ?? "shader failed to compile")
  return shader
}

function createRenderer(canvas: HTMLCanvasElement): Renderer | null {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: true })
  if (!gl) return null
  const program = gl.createProgram()!
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER))
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER))
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(program) ?? "program failed to link")
  const buffer = () => gl.createBuffer()!
  return {
    gl,
    program,
    position: buffer(),
    index: buffer(),
    buffers: {
      a_value0: buffer(),
      a_value1: buffer(),
      a_flow0: buffer(),
      a_flow1: buffer(),
    },
    held: { a_value0: null, a_value1: null, a_flow0: null, a_flow1: null },
    lut: gl.createTexture()!,
    indexCount: 0,
  }
}

/**
 * The mesh: at each station a vertex at the surface, one at each layer's
 * centre and one on the sea floor, joined to the next station's layer by
 * layer. So the picture follows the model's own layers, which hug the sea
 * floor, instead of a regular grid.
 */
export function sectionMesh(
  km: ArrayLike<number>,
  seabed: ArrayLike<number>,
  depths: ArrayLike<number>,
  layers: number
): { positions: Float32Array; indices: Uint32Array } {
  const stations = km.length
  const perStation = layers + 2
  const positions = new Float32Array(stations * perStation * 2)
  for (let s = 0; s < stations; s++) {
    const base = s * perStation * 2
    positions[base] = km[s]
    positions[base + 1] = seabed[s]
    for (let k = 0; k < layers; k++) {
      positions[base + 2 * (k + 1)] = km[s]
      positions[base + 2 * (k + 1) + 1] = depths[s * layers + k]
    }
    positions[base + 2 * (layers + 1)] = km[s]
    positions[base + 2 * (layers + 1) + 1] = 0
  }
  const indices = new Uint32Array((stations - 1) * (perStation - 1) * 6)
  let n = 0
  for (let s = 0; s < stations - 1; s++) {
    for (let k = 0; k < perStation - 1; k++) {
      const a = s * perStation + k
      const b = a + perStation
      indices.set([a, b, a + 1, a + 1, b, b + 1], n)
      n += 6
    }
  }
  return { positions, indices }
}

/**
 * Values laid out for the mesh's vertices: the deepest layer's value is
 * repeated on the sea floor and the top layer's at the surface (the model
 * says nothing about how a layer varies within itself).
 */
export function meshValues(
  values: ArrayLike<number>,
  stations: number,
  layers: number
): Float32Array {
  const perStation = layers + 2
  const out = new Float32Array(stations * perStation)
  for (let s = 0; s < stations; s++) {
    const base = s * perStation
    out[base] = values[s * layers]
    for (let k = 0; k < layers; k++) out[base + k + 1] = values[s * layers + k]
    out[base + layers + 1] = values[s * layers + layers - 1]
  }
  return out
}

interface Label {
  name: string
  x: number
  anchor: "start" | "middle" | "end"
}

/**
 * Names that fit along the top without running into each other. The two
 * ends of the line are placed first: they say where the section runs.
 */
export function fitLabels(
  places: { name: string; km: number }[],
  x: (km: number) => number,
  width: number
): Label[] {
  const sorted = [...places].sort((a, b) => a.km - b.km)
  const order = [sorted[0], sorted[sorted.length - 1], ...sorted.slice(1, -1)]
  const taken: [number, number][] = []
  const out: (Label & { km: number })[] = []
  for (const place of sorted.length > 1 ? order : sorted) {
    const at = x(place.km)
    const w = place.name.length * 5.9 + 8
    const anchor = at < w / 2 ? "start" : at > width - w / 2 ? "end" : "middle"
    const left = anchor === "start" ? at : anchor === "end" ? at - w : at - w / 2
    if (taken.some(([a, b]) => left < b && left + w > a)) continue
    taken.push([left, left + w])
    out.push({ name: place.name, x: at, anchor, km: place.km })
  }
  return out.sort((a, b) => a.km - b.km)
}

/**
 * Depth against distance along a line, coloured by a variable: a slice
 * through the water. Drawn with WebGL as a mesh that follows the model's
 * layers; the sea floor, axes, place names and the pointer's crosshair are
 * SVG on top.
 */
export default function SectionPlot({
  km,
  seabed,
  depths,
  layers,
  values,
  scale,
  valuesNext,
  blend = 0,
  flow,
  flowNext,
  flowThreshold = 0,
  places,
  stretch,
  hover,
  onHover,
  readout,
  height = 240,
  label,
}: SectionPlotProps) {
  const system = useUnitSystem()
  const depthUnit = shownUnit("m", system)
  const distanceUnit = shownUnit("km", system)
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const renderer = useRef<Renderer | null>(null)
  const [width, setWidth] = useState(0)
  const [unsupported, setUnsupported] = useState(false)

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) =>
      setWidth(Math.floor(entry.contentRect.width))
    )
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const stations = km.length
  const length = stations ? km[stations - 1] : 1
  const plotWidth = Math.max(1, width - MARGIN.left - MARGIN.right)
  const plotHeight = Math.max(1, height - MARGIN.top - MARGIN.bottom)
  const exponent = stretch ? 0.5 : 1

  const maxDepth = useMemo(() => {
    let deepest = 1
    for (let s = 0; s < stations; s++) deepest = Math.max(deepest, seabed[s])
    return deepest * 1.04
  }, [seabed, stations])

  const x = useMemo(
    () => scaleLinear().domain([0, length]).range([0, plotWidth]),
    [length, plotWidth]
  )
  const y = useMemo(
    () =>
      scalePow().exponent(exponent).domain([0, maxDepth]).range([0, plotHeight]),
    [exponent, maxDepth, plotHeight]
  )

  const mesh = useMemo(
    () => (depths && stations > 1 ? sectionMesh(km, seabed, depths, layers) : null),
    [km, seabed, depths, layers, stations]
  )

  // WebGL context: made once, for the life of the canvas
  useEffect(() => {
    if (!canvas.current) return
    try {
      renderer.current = createRenderer(canvas.current)
    } catch (error) {
      console.error(error)
    }
    // No WebGL: say so instead of showing an empty box
    if (!renderer.current) setUnsupported(true)
    // The context belongs to the canvas and goes with it; dropping it by
    // hand would leave a dead one behind when React re-runs this effect.
    return () => {
      renderer.current = null
    }
  }, [])

  // Vertex-order copies of the values, kept per source array so that a
  // month drawn before is recognised and not uploaded again.
  const expanded = useRef(new WeakMap<Float32Array, Float32Array>())
  useEffect(() => {
    const r = renderer.current
    const el = canvas.current
    if (!r || !el || !width) return
    const { gl, program } = r
    const dpr = window.devicePixelRatio || 1
    const w = Math.round(plotWidth * dpr)
    const h = Math.round(plotHeight * dpr)
    if (el.width !== w || el.height !== h) {
      el.width = w
      el.height = h
    }
    gl.viewport(0, 0, w, h)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    const forMesh = (source: Float32Array | null | undefined) => {
      if (!source) return null
      let out = expanded.current.get(source)
      if (!out) {
        out = meshValues(source, stations, layers)
        expanded.current.set(source, out)
      }
      return out
    }
    const v0 = forMesh(values)
    if (!mesh || !v0) return
    const v1 = forMesh(valuesNext) ?? v0
    const f0 = forMesh(flow)
    const f1 = forMesh(flowNext) ?? f0

    gl.useProgram(program)
    const attribute = (name: string, buffer: WebGLBuffer, size: number) => {
      const location = gl.getAttribLocation(program, name)
      if (location < 0) return
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.enableVertexAttribArray(location)
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0)
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, r.position)
    gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW)
    attribute("a_position", r.position, 2)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, r.index)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW)

    const upload = (name: Attribute, data: Float32Array) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, r.buffers[name])
      if (r.held[name] !== data) {
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW)
        r.held[name] = data
      }
      attribute(name, r.buffers[name], 1)
    }
    upload("a_value0", v0)
    upload("a_value1", v1)
    // Without a flow the attributes still need something to read
    upload("a_flow0", f0 ?? v0)
    upload("a_flow1", f1 ?? v0)

    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, r.lut)
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      256,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array(scale.lut.buffer, scale.lut.byteOffset, 1024)
    )
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

    const uniform = (name: string) => gl.getUniformLocation(program, name)
    gl.uniform1i(uniform("u_lut"), 0)
    gl.uniform2f(uniform("u_domain"), scale.domain[0], scale.domain[1])
    gl.uniform1f(uniform("u_length"), length)
    gl.uniform1f(uniform("u_maxDepth"), maxDepth)
    gl.uniform1f(uniform("u_exponent"), exponent)
    gl.uniform1f(uniform("u_blend"), valuesNext ? blend : 0)
    gl.uniform1f(uniform("u_showFlow"), f0 ? 1 : 0)
    gl.uniform1f(uniform("u_flowThreshold"), flowThreshold)
    gl.uniform1f(uniform("u_pixel"), dpr)
    gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_INT, 0)
  }, [
    mesh,
    stations,
    layers,
    values,
    valuesNext,
    blend,
    flow,
    flowNext,
    flowThreshold,
    scale,
    width,
    plotWidth,
    plotHeight,
    length,
    maxDepth,
    exponent,
  ])

  const ground = useMemo(() => {
    if (!stations) return ""
    let d = `M0,${plotHeight}`
    for (let s = 0; s < stations; s++)
      d += `L${x(km[s]).toFixed(1)},${y(seabed[s]).toFixed(1)}`
    return `${d}L${plotWidth},${plotHeight}Z`
  }, [stations, km, seabed, x, y, plotWidth, plotHeight])

  const depthTicks = useMemo(() => {
    if (!stretch) return ticksIn(depthUnit, 0, maxDepth, 5)
    let last = -Infinity
    return STRETCHED_TICKS.map((value) => ({
      value,
      at: depthUnit.toMetric(value),
    })).filter(({ at }) => {
      if (at > maxDepth || y(at) - last < 15) return false
      last = y(at)
      return true
    })
  }, [stretch, y, maxDepth, depthUnit])
  const labels = useMemo(
    () => fitLabels(places, x, plotWidth),
    [places, x, plotWidth]
  )

  const hoverAt = (clientX: number, clientY: number, target: Element) => {
    if (!stations) return
    const box = target.getBoundingClientRect()
    const station = nearestIndex(km, x.invert(clientX - box.left))
    const depth = y.invert(clientY - box.top)
    onHover({
      station,
      layer:
        depths && depth <= seabed[station]
          ? layerAtDepth(depths, layers, station, depth)
          : null,
    })
  }

  const marked = hover && hover.station < stations ? hover : null
  const markX = marked ? x(km[marked.station]) : 0
  const markY =
    marked && marked.layer !== null && depths
      ? y(depths[marked.station * layers + marked.layer])
      : null

  return (
    <div
      ref={wrap}
      className="relative w-full select-none"
      style={{ height }}
      role="img"
      aria-label={label}
      data-testid="section-plot"
    >
      <canvas
        ref={canvas}
        className="absolute"
        style={{
          left: MARGIN.left,
          top: MARGIN.top,
          width: plotWidth,
          height: plotHeight,
        }}
      />
      {width > 0 && (
        <svg
          width={width}
          height={height}
          className="absolute inset-0 text-[11px]"
          aria-hidden
        >
          <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
            <path
              d={ground}
              fill={GROUND}
              stroke={GROUND_EDGE}
              strokeWidth={1}
              strokeLinejoin="round"
              data-testid="section-seabed"
            />
            <line x1={0} x2={plotWidth} y1={0} y2={0} stroke="currentColor" opacity={0.6} />

            {depthTicks.map(({ at, value }) => (
              <g key={value} transform={`translate(0,${y(at)})`}>
                <line x1={-4} x2={0} stroke="currentColor" opacity={0.6} />
                <text
                  x={-7}
                  dy="0.32em"
                  textAnchor="end"
                  fill="currentColor"
                  className="tabular-nums"
                  opacity={0.85}
                >
                  {value}
                </text>
              </g>
            ))}
            <text
              transform={`translate(${-MARGIN.left + 10},${plotHeight / 2}) rotate(-90)`}
              textAnchor="middle"
              fill="currentColor"
              opacity={0.85}
            >
              Depth, {depthUnit.name}
            </text>

            {ticksIn(
              distanceUnit,
              0,
              length,
              Math.max(2, Math.floor(plotWidth / 90))
            ).map(({ at, value }) => (
              <g key={value} transform={`translate(${x(at)},${plotHeight})`}>
                <line y1={0} y2={4} stroke="currentColor" opacity={0.6} />
                <text
                  y={15}
                  textAnchor="middle"
                  fill="currentColor"
                  className="tabular-nums"
                  opacity={0.85}
                >
                  {value}
                </text>
              </g>
            ))}
            <text
              x={plotWidth}
              y={MARGIN.bottom - 3}
              dy={plotHeight}
              textAnchor="end"
              fill="currentColor"
              opacity={0.85}
            >
              {distanceUnit.name} along the line
            </text>

            {labels.map((l) => (
              <g key={l.name} transform={`translate(${l.x},0)`}>
                <line y1={-6} y2={0} stroke="currentColor" opacity={0.7} />
                <text y={-10} textAnchor={l.anchor} fill="currentColor">
                  {l.name}
                </text>
              </g>
            ))}

            {marked && (
              <g pointerEvents="none" data-testid="section-crosshair">
                <line
                  x1={markX}
                  x2={markX}
                  y1={0}
                  y2={plotHeight}
                  stroke="#000"
                  strokeWidth={3}
                  opacity={0.45}
                />
                <line
                  x1={markX}
                  x2={markX}
                  y1={0}
                  y2={plotHeight}
                  stroke="#fff"
                  strokeWidth={1.25}
                />
                {markY !== null && (
                  <circle
                    cx={markX}
                    cy={markY}
                    r={4.5}
                    fill="#fff"
                    stroke="#000"
                    strokeWidth={1.5}
                  />
                )}
              </g>
            )}
          </g>
        </svg>
      )}
      {/* The pointer target: just the plot, above the drawing */}
      <div
        className="absolute cursor-crosshair touch-none"
        style={{
          left: MARGIN.left,
          top: MARGIN.top,
          width: plotWidth,
          height: plotHeight,
        }}
        data-testid="section-plot-area"
        onPointerMove={(e) => hoverAt(e.clientX, e.clientY, e.currentTarget)}
        onPointerDown={(e) => hoverAt(e.clientX, e.clientY, e.currentTarget)}
        onPointerLeave={() => onHover(null)}
      />
      {marked && readout && (
        // Flips to the other side of the point near the right and bottom
        // edges, so it is never cut off
        <div
          role="status"
          data-testid="readout"
          className="map-surface pointer-events-none absolute z-10 w-max max-w-60 rounded border px-2 py-1 text-xs leading-snug tabular-nums shadow"
          style={{
            left: MARGIN.left + markX,
            top: MARGIN.top + (markY ?? 0),
            transform: `translate(${markX > plotWidth - 260 ? "calc(-100% - 12px)" : "12px"}, ${(markY ?? 0) > plotHeight - 90 ? "calc(-100% - 12px)" : "12px"})`,
          }}
        >
          {readout}
        </div>
      )}
      {unsupported && (
        <p className="absolute inset-0 flex items-center justify-center text-xs">
          This browser can&rsquo;t draw the section (WebGL 2 is unavailable).
        </p>
      )}
    </div>
  )
}
