import { SolidPolygonLayer } from "@deck.gl/layers"

/**
 * Polygons as a loading skeleton: a faint fill, with a band of light that
 * sweeps across the screen. The band is worked out for each screen pixel, so it
 * runs on from one polygon to the next and is as wide at any zoom. The layer
 * asks for its own frames: nothing in React changes while it moves.
 */

/** From one band to the next: the map's width, within these, CSS pixels */
const NARROWEST_PX = 500
const WIDEST_PX = 1200
const SWEEP_SECONDS = 1.8
const FADE_IN_SECONDS = 0.4
/** Of the fill's opacity: between the bands, and all over when it stands still */
const REST = 0.3
const STILL = 0.6

const uniformBlock = `\
layout(std140) uniform shimmerUniforms {
  float sweep;
  float bandWidth;
  float fade;
  float still;
} shimmer;
`

const shimmerUniforms = {
  name: "shimmer",
  fs: uniformBlock,
  uniformTypes: {
    sweep: "f32",
    bandWidth: "f32",
    fade: "f32",
    still: "f32",
  },
  inject: {
    "fs:DECKGL_FILTER_COLOR": `\
float along = fract((gl_FragCoord.x - 0.4 * gl_FragCoord.y) / shimmer.bandWidth - shimmer.sweep);
float light = smoothstep(0.45, 1.0, 1.0 - abs(2.0 * along - 1.0));
color.a *= shimmer.fade * mix(mix(${REST.toFixed(2)}, 1.0, light), ${STILL.toFixed(2)}, shimmer.still);
`,
  },
}

interface ShimmerProps {
  /** For readers who asked for less motion: only the fill */
  isStill?: boolean
}

interface ShimmerState {
  startedAt: number
  loop: { layer: ShimmerLayer; raf: number }
  topModel?: {
    shaderInputs: { setProps: (props: Record<string, unknown>) => void }
  }
}

export class ShimmerLayer<DataT = unknown> extends SolidPolygonLayer<
  DataT,
  ShimmerProps
> {
  static layerName = "ShimmerLayer"

  getShaders(type: "top" | "side") {
    const shaders = super.getShaders(type) as { modules: unknown[] }
    return { ...shaders, modules: [...shaders.modules, shimmerUniforms] }
  }

  initializeState() {
    super.initializeState()
    const loop = { layer: this as unknown as ShimmerLayer, raf: 0 }
    const tick = () => {
      loop.raf = requestAnimationFrame(tick)
      if (!loop.layer.props.isStill) loop.layer.setNeedsRedraw()
    }
    loop.raf = requestAnimationFrame(tick)
    this.setState({ loop, startedAt: performance.now() })
  }

  updateState(params: Parameters<SolidPolygonLayer<DataT>["updateState"]>[0]) {
    super.updateState(params as never)
    // deck.gl hands the state on to a new layer object on every render
    this.shimmer.loop.layer = this as unknown as ShimmerLayer
  }

  finalizeState(context: Parameters<SolidPolygonLayer["finalizeState"]>[0]) {
    cancelAnimationFrame(this.shimmer.loop.raf)
    super.finalizeState(context)
  }

  draw(options: Parameters<SolidPolygonLayer["draw"]>[0]) {
    const { startedAt, topModel } = this.shimmer
    const { isStill } = this.props
    const seconds = (performance.now() - startedAt) / 1000
    const width = this.context.viewport.width
    topModel?.shaderInputs.setProps({
      shimmer: {
        sweep: (seconds / SWEEP_SECONDS) % 1,
        bandWidth:
          Math.min(WIDEST_PX, Math.max(NARROWEST_PX, width)) *
          (this.context.device.canvasContext?.cssToDeviceRatio() ?? 1),
        // Standing still there are no more frames to fade in with
        fade: isStill ? 1 : Math.min(1, seconds / FADE_IN_SECONDS),
        still: isStill ? 1 : 0,
      },
    })
    super.draw(options)
  }

  private get shimmer() {
    return this.state as unknown as ShimmerState
  }
}
