import type { Layer } from "@deck.gl/core"
import { MaskExtension, type MaskExtensionProps } from "@deck.gl/extensions"

/**
 * MaskExtension with a smooth edge.
 *
 * deck.gl's mask is a 2048 px texture that is either in or out at each texel,
 * and it keeps or drops each screen pixel whole. A coast cut that way is a
 * staircase, worst where a texel is larger than a screen pixel (high density
 * screens). Here the mask is averaged over the texels around each pixel,
 * which rounds the steps off, and the edge of the average is faded over a
 * screen pixel and a half: smooth, and hardly wider.
 */

/**
 * The mask's value at `uv`, 0 inside its polygons and 1 outside, averaged.
 * Needs the mask shader module. Nine linearly filtered taps, weighted towards
 * the middle, over about a screen pixel either way (at least the texels next
 * to the point, where a texel is larger than a pixel).
 */
export const SMOOTH_MASK_GLSL = `\
float mask_channelValue(vec2 uv) {
  vec4 m = texture(mask_texture, uv);
  return mask.channel == 0 ? m.r : mask.channel == 1 ? m.g : mask.channel == 2 ? m.b : m.a;
}
// How far apart the taps are. It takes a derivative, so call it outside any
// branch that differs from pixel to pixel.
vec2 mask_tapSpacing() {
  return max(0.75 / vec2(textureSize(mask_texture, 0)), fwidth(mask_texCoords) * 0.7);
}
float mask_smoothValue(vec2 uv, vec2 r) {
  float sum = 0.0;
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      float weight = float((2 - x * x) * (2 - y * y));
      sum += weight * mask_channelValue(uv + r * vec2(x, y));
    }
  }
  return sum / 16.0;
}
`

interface ShaderModule {
  inject: Record<string, string>
}

export class SmoothMaskExtension extends MaskExtension {
  static extensionName = "SmoothMaskExtension"

  getShaders(this: Layer<MaskExtensionProps>) {
    const shaders = MaskExtension.prototype.getShaders.call(this) as {
      modules: ShaderModule[]
    }
    const [mask] = shaders.modules
    return {
      ...shaders,
      modules: [
        {
          ...mask,
          // luma.gl keeps a module's parsed injections here and never reads
          // `inject` again: the copy must not take the original's with it
          instance: undefined,
          inject: {
            ...mask.inject,
            "fs:#decl": `${mask.inject["fs:#decl"]}
float mask_coverage = 1.0;
${SMOOTH_MASK_GLSL}`,
            "fs:#main-start": `\
if (mask.enabled) {
  float value = mask_smoothValue(mask_texCoords, mask_tapSpacing());
  float kept = mask.inverted ? value : 1.0 - value;
  mask_coverage = clamp((kept - 0.5) / max(1.5 * fwidth(kept), 1e-4) + 0.5, 0.0, 1.0);
  if (mask_coverage <= 0.0) discard;
}
`,
            // before picking, which overwrites the colour
            "fs:DECKGL_FILTER_COLOR": `color.a *= mask_coverage;`,
          },
        },
      ],
    }
  }
}
