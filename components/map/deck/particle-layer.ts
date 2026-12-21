import {
  Layer,
  project32,
  type DefaultProps,
  type LayerContext,
  type LayerProps,
  type UpdateParameters,
} from "@deck.gl/core"
import type { Buffer, Texture } from "@luma.gl/core"
import { BufferTransform, Model } from "@luma.gl/engine"

import type { ColorScale } from "@/lib/ocean/colormap"
import { buildIndexLookups } from "@/lib/ocean/field-texture"
import { mercatorY, type OceanGrid } from "@/lib/ocean/grid"

/**
 * A velocity field drawn as particles that drift with the flow and leave
 * short fading trails, like a wind map.
 *
 * Everything per particle happens on the GPU:
 *   - a transform-feedback pass moves every particle by the velocity under
 *     it (read from a texture of the field's own bytes) and respawns those
 *     that reach land, leave the view or grow old;
 *   - the trail is the particle's last positions, kept as a ring of buffers
 *     the simulation writes into in turn, and drawn as instanced segments.
 *
 * Per frame the CPU sets a few uniforms and issues one transform and a
 * dozen draw calls, whatever the particle count.
 *
 * Trails are positions on the map, not pixels on the screen, so they stay
 * in place while the map is dragged or zoomed and the flow never has to be
 * cleared and rebuilt.
 *
 * Particles respawn anywhere in the visible area with equal chance, and a
 * particle whose spawn point is on land sits out one lifetime, so the
 * number per square pixel of water is the same at every zoom. On-screen
 * speed is set in pixels (not metres), so slow water still visibly moves
 * when zoomed out and fast water doesn't streak when zoomed in.
 *
 * Why not an existing layer: weatherlayers-gl is MPL-2.0 or a commercial
 * licence, and deck.gl-particle is MPL-2.0 and written for deck.gl 8.
 */

export interface ParticleStats {
  /** particles being simulated (alive or waiting to respawn) */
  count: number
  /** the most the layer would use at this window size */
  target: number
  /** time between animation frames, smoothed, ms */
  frameMs: number
  /** JavaScript time spent on the simulation step and the draw calls, ms */
  cpuMs: number
}

export type ParticleLayerProps = LayerProps & {
  grid: OceanGrid
  /**
   * The field: east and north bytes side by side for each cell, rows south
   * to north (see interleave in lib/ocean/currents.ts). While null the
   * layer keeps showing the last field it was given. Pass the same array
   * for the same field: one already on the GPU is not uploaded again.
   */
  frame: Uint8Array | null
  /** The following time step and how far towards it to draw, 0..1 */
  frameNext?: Uint8Array | null
  blend?: number
  /** speed of a component at byte 0 or 254, in the units of `scale` */
  maxComponent: number
  /** colour by speed */
  scale: ColorScale
  /** screen pixels per second that water at `scale.domain[1]` moves */
  pixelsPerSecond?: number
  /** how long a trail lasts, seconds */
  trailSeconds?: number
  /** trail width in pixels */
  width?: number
  /** how long a particle lives, seconds (each varies between 0.5x and 1.5x) */
  lifeSeconds?: number
  /** screen area per particle slot, in square pixels */
  areaPerParticle?: number
  /** upper limit on particles, whatever the window size */
  maxParticles?: number
  /** called about once a second */
  onStats?: (stats: ParticleStats) => void
}

/** Trail history length: positions kept per particle */
const HISTORY = 12
const MIN_PARTICLES = 1500
/** The view is widened by this fraction, so trails don't end at its edge */
const VIEW_MARGIN = 0.08

const hashGlsl = `\
uint pcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
// 0..1
float rand(uint seed) {
  return float(pcg(seed) >> 8u) / 16777216.0;
}
// A particle's own lifetime, the same every time it is asked for
float lifetimeOf(uint id, float life) {
  return life * (0.5 + rand(id * 2u + 1u));
}
`

const simBlock = `\
layout(std140) uniform simUniforms {
  vec4 view;
  vec2 gridSize;
  vec2 uvPerPixel;
  float lookupSize;
  float blend;
  float maxComponent;
  float dt;
  float pixelsPerUnit;
  float life;
  float seed;
} sim;
`

const simUniforms = {
  name: "sim",
  vs: simBlock,
  uniformTypes: {
    view: "vec4<f32>",
    gridSize: "vec2<f32>",
    uvPerPixel: "vec2<f32>",
    lookupSize: "f32",
    blend: "f32",
    maxComponent: "f32",
    dt: "f32",
    pixelsPerUnit: "f32",
    life: "f32",
    seed: "f32",
  },
} as const

/**
 * Particle state: xy is the position as a fraction across the field's
 * rectangle (x west to east, y north to south, even in Web Mercator like
 * the field layer's texture coordinate), z the age in seconds (negative
 * while waiting to respawn) and w the speed there.
 */
const simVs = `\
#version 300 es
#define SHADER_NAME particle-layer-simulation

precision highp float;

uniform highp sampler2D velocityTexture;
uniform highp sampler2D nextVelocityTexture;
uniform highp sampler2D colLookupTexture;
uniform highp sampler2D rowLookupTexture;

in vec4 aState;
out vec4 vState;

${hashGlsl}

// Continuous cell coordinate at a position 0..1 across the field
float cellCoordinate(highp sampler2D lookup, float t) {
  float x = clamp(t, 0.0, 1.0) * (sim.lookupSize - 1.0);
  int i = int(floor(x));
  int j = min(i + 1, int(sim.lookupSize) - 1);
  float a = texelFetch(lookup, ivec2(i, 0), 0).r;
  float b = texelFetch(lookup, ivec2(j, 0), 0).r;
  return mix(a, b, x - float(i));
}

// east, north and 1 for water or 0 for land, from one cell's bytes
vec3 decode(vec2 texel) {
  if (texel.r > 0.999) {
    return vec3(0.0);
  }
  // 127 is zero; the size is the square of the distance from it
  vec2 s = (texel * 255.0 - 127.0) / 127.0;
  return vec3(s * abs(s) * sim.maxComponent, 1.0);
}

vec3 cellVelocity(ivec2 cell) {
  ivec2 at = clamp(cell, ivec2(0), ivec2(sim.gridSize) - 1);
  vec3 v = decode(texelFetch(velocityTexture, at, 0).rg);
  if (sim.blend > 0.0) {
    // Land is the same in both time steps
    v = mix(v, decode(texelFetch(nextVelocityTexture, at, 0).rg), sim.blend);
  }
  return v;
}

// Velocity at a position; z is 0 on land or outside the field
vec3 velocityAt(vec2 uv) {
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) {
    return vec3(0.0);
  }
  vec2 cell = vec2(
    cellCoordinate(colLookupTexture, uv.x),
    cellCoordinate(rowLookupTexture, uv.y)
  );
  if (cellVelocity(ivec2(floor(cell))).z < 0.5) {
    return vec3(0.0);
  }
  // Blend the four nearest cell centres. Land counts as still water, so
  // the flow slows towards a coast instead of running into it.
  vec2 p = cell - 0.5;
  ivec2 base = ivec2(floor(p));
  vec2 f = p - vec2(base);
  vec2 sum = vec2(0.0);
  for (int dy = 0; dy <= 1; dy++) {
    for (int dx = 0; dx <= 1; dx++) {
      float w = (dx == 0 ? 1.0 - f.x : f.x) * (dy == 0 ? 1.0 - f.y : f.y);
      sum += cellVelocity(base + ivec2(dx, dy)).xy * w;
    }
  }
  return vec3(sum, 1.0);
}

void main(void) {
  uint id = uint(gl_VertexID);
  float life = lifetimeOf(id, sim.life);
  vec2 position = aState.xy;
  float age = aState.z;
  float speed = aState.w;
  bool respawn = false;

  if (age < 0.0) {
    age += sim.dt;
    respawn = age >= 0.0;
  } else {
    age += sim.dt;
    vec3 v = velocityAt(position);
    if (v.z < 0.5) {
      respawn = true;
    } else {
      // uv's y runs north to south
      position += v.xy * vec2(1.0, -1.0) * sim.pixelsPerUnit * sim.dt * sim.uvPerPixel;
      speed = length(v.xy);
      respawn = age > life ||
        any(lessThan(position, sim.view.xy)) ||
        any(greaterThan(position, sim.view.zw));
    }
  }

  if (respawn) {
    uint s = pcg(id ^ pcg(uint(sim.seed)));
    vec2 candidate = mix(sim.view.xy, sim.view.zw, vec2(rand(s), rand(s ^ 0x9e3779b9u)));
    vec3 v = velocityAt(candidate);
    if (v.z > 0.5) {
      position = candidate;
      age = 0.0;
      speed = length(v.xy);
    } else {
      // On land: sit out a lifetime. Trying again at once would pack every
      // particle into whatever water is in view.
      age = -life;
    }
  }

  vState = vec4(position, age, speed);
  gl_Position = vec4(0.0);
}
`

const trailBlock = `\
layout(std140) uniform trailUniforms {
  vec4 bounds;
  vec2 domain;
  float ageFrom;
  float ageTo;
  float duration;
  float width;
  float life;
} trail;
`

const trailUniforms = {
  name: "trail",
  vs: trailBlock,
  fs: trailBlock,
  uniformTypes: {
    bounds: "vec4<f32>",
    domain: "vec2<f32>",
    ageFrom: "f32",
    ageTo: "f32",
    duration: "f32",
    width: "f32",
    life: "f32",
  },
} as const

/**
 * One instance is one piece of one particle's trail: from where it was
 * `ageFrom` seconds ago to where it was `ageTo` seconds ago, as a thin
 * rectangle facing the screen.
 */
const vs = `\
#version 300 es
#define SHADER_NAME particle-layer-vertex-shader

precision highp float;

uniform sampler2D lutTexture;

in vec4 aLive;
in vec4 aFrom;
in vec4 aTo;

out vec4 vColor;
out float vSide;

${hashGlsl}

vec3 lngLat(vec2 uv) {
  float y = trail.bounds.z - uv.y * trail.bounds.w;
  return vec3(
    trail.bounds.x + uv.x * trail.bounds.y,
    // (PI comes from deck.gl's projection module)
    degrees(2.0 * atan(exp(y)) - PI / 2.0),
    0.0
  );
}

void main(void) {
  float end = float(gl_VertexID / 2);
  float side = float(gl_VertexID % 2) * 2.0 - 1.0;

  vec4 commonFrom;
  vec4 commonTo;
  vec3 worldFrom = lngLat(aFrom.xy);
  vec3 worldTo = lngLat(aTo.xy);
  vec4 clipFrom = project_position_to_clipspace(worldFrom, vec3(0.0), vec3(0.0), commonFrom);
  vec4 clipTo = project_position_to_clipspace(worldTo, vec3(0.0), vec3(0.0), commonTo);

  // Both ends must belong to the particle's present life: a position from
  // before a respawn is somewhere else on the map. Ages count the same
  // seconds as the trail's, so they agree exactly unless it respawned.
  bool valid = aLive.z >= 0.0 && aFrom.z >= 0.0 && aTo.z >= 0.0 &&
    abs(aLive.z - aFrom.z - trail.ageFrom) < 0.002 &&
    abs(aLive.z - aTo.z - trail.ageTo) < 0.002;

  vec2 screenFrom = clipFrom.xy / clipFrom.w * project.viewportSize;
  vec2 screenTo = clipTo.xy / clipTo.w * project.viewportSize;
  vec2 along = screenTo - screenFrom;
  float len = length(along);
  if (!valid || len < 1.0e-5) {
    // Nothing to draw: a point has no area
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    vColor = vec4(0.0);
    vSide = 0.0;
    return;
  }
  vec2 normal = vec2(-along.y, along.x) / len;

  bool atFrom = end < 0.5;
  gl_Position = atFrom ? clipFrom : clipTo;
  geometry.worldPosition = atFrom ? worldFrom : worldTo;
  geometry.position = atFrom ? commonFrom : commonTo;
  DECKGL_FILTER_GL_POSITION(gl_Position, geometry);
  // A pixel wider than asked, for the soft edge the fragment shader adds
  gl_Position.xy +=
    project_pixel_size_to_clipspace(normal * side * (trail.width + 1.0) * 0.5) * gl_Position.w;

  float speed = atFrom ? aFrom.w : aTo.w;
  float t = clamp((speed - trail.domain.x) / (trail.domain.y - trail.domain.x), 0.0, 1.0);
  vec4 color = texture(lutTexture, vec2((t * 255.0 + 0.5) / 256.0, 0.5));

  // Fades: along the trail, in after spawning and out before the end of
  // the particle's life, so nothing pops; and slow water is fainter.
  float age = atFrom ? trail.ageFrom : trail.ageTo;
  float fade = pow(clamp(1.0 - age / trail.duration, 0.0, 1.0), 1.5);
  float life = lifetimeOf(uint(gl_InstanceID), trail.life);
  fade *= smoothstep(0.0, 0.35, aLive.z) * (1.0 - smoothstep(life - 0.6, life, aLive.z));
  fade *= mix(0.45, 1.0, sqrt(t));

  vColor = vec4(color.rgb, fade);
  vSide = side;
}
`

const fs = `\
#version 300 es
#define SHADER_NAME particle-layer-fragment-shader

precision highp float;

in vec4 vColor;
in float vSide;

out vec4 fragColor;

void main(void) {
  // Soft edges: full strength across the asked width, then a pixel's fall-off
  float inner = trail.width / (trail.width + 1.0);
  float edge = 1.0 - smoothstep(inner, 1.0, abs(vSide));
  fragColor = vec4(vColor.rgb, vColor.a * edge * layer.opacity);
  if (fragColor.a < 0.004) {
    discard;
  }
  DECKGL_FILTER_COLOR(fragColor, geometry);
}
`

const NEAREST = {
  minFilter: "nearest",
  magFilter: "nearest",
  addressModeU: "clamp-to-edge",
  addressModeV: "clamp-to-edge",
} as const

const LINEAR = { ...NEAREST, minFilter: "linear", magFilter: "linear" } as const

/** A velocity texture and the field it currently holds */
interface Slot {
  texture: Texture
  source: Uint8Array | null
}

// A type alias, not an interface: deck.gl's layer state is an indexed record
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
type ParticleState = {
  model?: Model
  transform?: BufferTransform
  slots?: [Slot, Slot]
  velocityTexture?: Texture
  nextVelocityTexture?: Texture
  colLookupTexture?: Texture
  rowLookupTexture?: Texture
  lutTexture?: Texture
  lookupSize: number
  /** HISTORY ring buffers, then two spare ones for the frames in between */
  buffers?: Buffer[]
  capacity: number
  /** buffer holding the present positions */
  current: number
  /** ring slot written most recently, and the simulation time of each */
  head: number
  ringTime: number[]
  /** simulation time, seconds */
  clock: number
  count: number
  target: number
  frameMs: number
  stepMs: number
  drawMs: number
  slowFor: number
  fastFor: number
  statsAt: number
  frameNumber: number
  loop: { layer: ParticleLayer; raf: number; last: number }
}

const defaultProps: DefaultProps<ParticleLayerProps> = {
  grid: { type: "object", value: null as never },
  frame: { type: "object", value: null },
  frameNext: { type: "object", value: null },
  blend: { type: "number", value: 0 },
  maxComponent: { type: "number", value: 1 },
  scale: { type: "object", value: null as never },
  pixelsPerSecond: { type: "number", value: 100 },
  trailSeconds: { type: "number", value: 0.9 },
  width: { type: "number", value: 1 },
  lifeSeconds: { type: "number", value: 5 },
  areaPerParticle: { type: "number", value: 80 },
  maxParticles: { type: "number", value: 60000 },
  onStats: { type: "function", value: null as never, optional: true },
}

export class ParticleLayer extends Layer<ParticleLayerProps> {
  static layerName = "ParticleLayer"
  static defaultProps = defaultProps

  declare state: ParticleState

  getShaders() {
    return super.getShaders({ vs, fs, modules: [project32, trailUniforms] })
  }

  initializeState() {
    const loop = { layer: this as ParticleLayer, raf: 0, last: 0 }
    this.state = {
      lookupSize: 0,
      capacity: 0,
      current: HISTORY,
      head: 0,
      ringTime: new Array(HISTORY).fill(-Infinity),
      clock: 0,
      count: 0,
      target: 0,
      frameMs: 16.7,
      stepMs: 0,
      drawMs: 0,
      slowFor: 0,
      fastFor: 0,
      statsAt: 0,
      frameNumber: 0,
      loop,
    }
    // The simulation runs from its own animation-frame callback, not from
    // draw(): a transform is a render pass of its own, and draw() is
    // called inside deck.gl's.
    const tick = (now: number) => {
      loop.raf = requestAnimationFrame(tick)
      const elapsed = loop.last ? now - loop.last : 16.7
      loop.last = now
      loop.layer.step(elapsed)
    }
    loop.raf = requestAnimationFrame(tick)
  }

  updateState(params: UpdateParameters<this>) {
    super.updateState(params)
    const { props, oldProps, changeFlags } = params
    const state = this.state
    const { device } = this.context
    // deck.gl makes a new layer object on every render and hands it the
    // old one's state; the animation loop must call the new one
    state.loop.layer = this

    if (!state.model || changeFlags.extensionsChanged) {
      state.model?.destroy()
      state.model = new Model(device, {
        ...this.getShaders(),
        id: this.props.id,
        bufferLayout: [
          { name: "aLive", format: "float32x4", stepMode: "instance" },
          { name: "aFrom", format: "float32x4", stepMode: "instance" },
          { name: "aTo", format: "float32x4", stepMode: "instance" },
        ],
        topology: "triangle-strip",
        vertexCount: 4,
        isInstanced: true,
      })
    }
    if (!state.transform) {
      state.transform = new BufferTransform(device, {
        id: `${this.props.id}-simulation`,
        vs: simVs,
        bufferLayout: [{ name: "aState", format: "float32x4" }],
        modules: [simUniforms],
        outputs: ["vState"],
        disableWarnings: true,
      })
    }

    const { grid, frame, frameNext, scale, maxParticles } = props
    const gridChanged = grid !== oldProps.grid || !state.slots
    if (gridChanged) {
      this.destroyTextures()
      const lookups = buildIndexLookups(grid)
      const lookupTexture = (data: Float32Array) => {
        const texture = device.createTexture({
          format: "r32float",
          width: lookups.size,
          height: 1,
          sampler: NEAREST,
        })
        texture.writeData(data)
        return texture
      }
      state.colLookupTexture = lookupTexture(lookups.col)
      state.rowLookupTexture = lookupTexture(lookups.row)
      state.lookupSize = lookups.size
      const slot = (): Slot => ({
        texture: device.createTexture({
          format: "rg8unorm",
          width: grid.cols,
          height: grid.rows,
          sampler: NEAREST,
        }),
        source: null,
      })
      state.slots = [slot(), slot()]
      state.lutTexture = device.createTexture({
        format: "rgba8unorm",
        width: 256,
        height: 1,
        sampler: LINEAR,
      })
    }

    if (
      gridChanged ||
      frame !== oldProps.frame ||
      (frameNext ?? null) !== (oldProps.frameNext ?? null)
    ) {
      const bytes = grid.rows * grid.cols * 2
      const slots = state.slots!
      const upload = (slot: Slot, field: Uint8Array) => {
        if (slot.source !== field) {
          slot.texture.writeData(field)
          slot.source = field
        }
        return slot.texture
      }
      // No frame (still loading): keep drawing the one already there
      if (frame && frame.length === bytes) {
        // During playback the step that was "next" becomes the current
        // one: it is already in a slot, so only the new "next" is uploaded.
        const held = slots.findIndex((s) => s.source === frame)
        const current = held >= 0 ? held : slots[0].source === frameNext ? 1 : 0
        state.velocityTexture = upload(slots[current], frame)
        state.nextVelocityTexture =
          frameNext && frameNext.length === bytes
            ? upload(slots[1 - current], frameNext)
            : undefined
      }
    }

    if (gridChanged || scale !== oldProps.scale) {
      state.lutTexture!.writeData(
        new Uint8Array(scale.lut.buffer, scale.lut.byteOffset, 256 * 4)
      )
    }

    const capacity = Math.max(MIN_PARTICLES, Math.round(maxParticles!))
    if (capacity !== state.capacity) {
      for (const buffer of state.buffers ?? []) buffer.destroy()
      // Every particle starts waiting, for up to half a second, so they
      // appear over a moment rather than all at once
      const initial = new Float32Array(capacity * 4)
      for (let i = 0; i < capacity; i++) {
        initial[i * 4 + 2] = -0.02 - 0.5 * Math.random()
      }
      state.buffers = Array.from({ length: HISTORY + 2 }, (_, i) =>
        device.createBuffer({
          id: `${this.props.id}-positions-${i}`,
          data: initial,
        })
      )
      state.capacity = capacity
      state.current = HISTORY
      state.ringTime.fill(-Infinity)
      state.count = 0
    }
  }

  /** Advance the simulation by one animation frame. */
  step(elapsedMs: number) {
    const state = this.state
    const viewport = this.context?.viewport
    if (
      !state?.transform ||
      !state.buffers ||
      !state.velocityTexture ||
      !viewport ||
      !this.props.visible
    ) {
      return
    }
    const started = performance.now()
    const {
      grid,
      blend,
      maxComponent,
      scale,
      pixelsPerSecond,
      trailSeconds,
      lifeSeconds,
      areaPerParticle,
    } = this.props

    // How many particles: by window area, fewer if frames are arriving late
    const target = Math.min(
      state.capacity,
      Math.max(
        MIN_PARTICLES,
        Math.round((viewport.width * viewport.height) / areaPerParticle!)
      )
    )
    state.target = target
    this.govern(elapsedMs, target)

    // A long gap (a hidden tab) shouldn't fling the particles
    const dt = Math.min(elapsedMs, 50) / 1000
    state.clock += dt

    // The visible area, as fractions across the field's rectangle
    const { west, east, south, north } = grid.bounds
    const yN = mercatorY(north)
    const yS = mercatorY(south)
    const [vWest, vSouth, vEast, vNorth] = viewport.getBounds()
    const clampLat = (lat: number) => Math.max(-85, Math.min(85, lat))
    let u0 = (vWest - west) / (east - west)
    let u1 = (vEast - west) / (east - west)
    let v0 = (yN - mercatorY(clampLat(vNorth))) / (yN - yS)
    let v1 = (yN - mercatorY(clampLat(vSouth))) / (yN - yS)
    const mu = (u1 - u0) * VIEW_MARGIN
    const mv = (v1 - v0) * VIEW_MARGIN
    u0 = Math.max(0, u0 - mu)
    u1 = Math.min(1, u1 + mu)
    v0 = Math.max(0, v0 - mv)
    v1 = Math.min(1, v1 + mv)

    // Size of the field's rectangle in screen pixels at this zoom
    const worldPx = 512 * 2 ** viewport.zoom
    const widthPx = ((east - west) / 360) * worldPx
    const heightPx = ((yN - yS) / (2 * Math.PI)) * worldPx

    // Where this frame's positions go: into the ring when a trail point is
    // due (replacing the oldest), otherwise into the spare buffer
    const interval = trailSeconds! / HISTORY
    const due = state.clock - state.ringTime[state.head] >= interval
    let output: number
    if (due) {
      state.head = (state.head + 1) % HISTORY
      state.ringTime[state.head] = state.clock
      output = state.head
    } else {
      output = state.current === HISTORY ? HISTORY + 1 : HISTORY
    }

    const blending = !!state.nextVelocityTexture && !!blend && blend > 0
    const { transform } = state
    transform.model.setVertexCount(state.count)
    transform.model.shaderInputs.setProps({
      sim: {
        velocityTexture: state.velocityTexture,
        // A sampler must be bound to something even when it isn't read
        nextVelocityTexture: blending
          ? state.nextVelocityTexture
          : state.velocityTexture,
        colLookupTexture: state.colLookupTexture,
        rowLookupTexture: state.rowLookupTexture,
        view: [u0, v0, u1, v1],
        gridSize: [grid.cols, grid.rows],
        uvPerPixel: [1 / widthPx, 1 / heightPx],
        lookupSize: state.lookupSize,
        blend: blending ? Math.min(1, blend!) : 0,
        maxComponent,
        dt,
        pixelsPerUnit: pixelsPerSecond! / scale.domain[1],
        life: lifeSeconds,
        seed: state.frameNumber++ % 16777216,
      },
    })
    transform.run({
      inputBuffers: { aState: state.buffers[state.current] },
      outputBuffers: { vState: state.buffers[output] },
      // Nothing is drawn; leave the canvas as it is
      clearColor: false,
      clearDepth: false,
      clearStencil: false,
    })
    state.current = output

    this.setNeedsRedraw()
    state.stepMs += (performance.now() - started - state.stepMs) * 0.05
    if (started - state.statsAt > 1000) {
      state.statsAt = started
      this.props.onStats?.({
        count: state.count,
        target,
        frameMs: state.frameMs,
        cpuMs: state.stepMs + state.drawMs,
      })
    }
  }

  /**
   * Fit the particle count to the device: shed a fifth when frames have
   * been late for a second, add some back when they have been on time for
   * two. The measure is the time between animation frames, which is what
   * the viewer sees.
   */
  private govern(elapsedMs: number, target: number) {
    const state = this.state
    if (state.count === 0) {
      state.count = target
      return
    }
    // Ignore the gap after a hidden tab or a blocked main thread
    if (elapsedMs < 250) {
      state.frameMs += (elapsedMs - state.frameMs) * 0.1
    }
    state.slowFor = state.frameMs > 24 ? state.slowFor + elapsedMs : 0
    state.fastFor = state.frameMs < 19 ? state.fastFor + elapsedMs : 0
    if (state.slowFor > 1000) {
      state.count = Math.max(MIN_PARTICLES, Math.round(state.count * 0.8))
      state.slowFor = 0
    } else if (state.fastFor > 2000 && state.count < target) {
      state.count = Math.min(target, Math.round(state.count * 1.15))
      state.fastFor = 0
    }
    // A smaller window needs fewer straight away
    state.count = Math.min(state.count, target)
  }

  draw() {
    const state = this.state
    const { model, buffers } = state
    if (!model || !buffers || !state.velocityTexture || state.count === 0) {
      return
    }
    const started = performance.now()
    const { grid, scale, trailSeconds, width, lifeSeconds } = this.props
    const { west, east, south, north } = grid.bounds
    const yN = mercatorY(north)
    const live = buffers[state.current]
    model.setInstanceCount(state.count)

    // Newest first: the particle to its latest trail point, then back
    // through the ring
    let from = state.current
    let ageFrom = 0
    for (let k = 0; k < HISTORY; k++) {
      const to = (state.head - k + HISTORY) % HISTORY
      const ageTo = state.clock - state.ringTime[to]
      if (!(ageTo <= trailSeconds! * 1.5)) break
      if (to !== from) {
        model.setAttributes({
          aLive: live,
          aFrom: buffers[from],
          aTo: buffers[to],
        })
        model.shaderInputs.setProps({
          trail: {
            lutTexture: state.lutTexture,
            bounds: [west, east - west, yN, yN - mercatorY(south)],
            domain: scale.domain,
            ageFrom,
            ageTo,
            duration: trailSeconds,
            width,
            life: lifeSeconds,
          },
        })
        model.draw(this.context.renderPass)
      }
      from = to
      ageFrom = ageTo
    }
    state.drawMs += (performance.now() - started - state.drawMs) * 0.05
  }

  finalizeState(context: LayerContext) {
    const state = this.state
    cancelAnimationFrame(state.loop.raf)
    this.destroyTextures()
    for (const buffer of state.buffers ?? []) buffer.destroy()
    state.buffers = undefined
    state.transform?.destroy()
    state.transform = undefined
    super.finalizeState(context)
  }

  private destroyTextures() {
    const state = this.state
    for (const slot of state.slots ?? []) slot.texture.destroy()
    state.slots = undefined
    state.velocityTexture = undefined
    state.nextVelocityTexture = undefined
    for (const key of [
      "colLookupTexture",
      "rowLookupTexture",
      "lutTexture",
    ] as const) {
      state[key]?.destroy()
      state[key] = undefined
    }
  }
}
