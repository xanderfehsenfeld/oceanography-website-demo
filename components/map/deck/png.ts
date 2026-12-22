/**
 * A PNG decoder for elevation tiles, in plain JavaScript.
 *
 * Elevation tiles carry numbers, not colours: in the Terrarium encoding one
 * step of the red channel is 256 m. Decoding them through a canvas
 * (createImageBitmap, drawImage, getImageData) lets the browser treat them
 * as colours on the way: colour management on wide-gamut displays, and the
 * noise some browsers add to canvas read-backs against fingerprinting, both
 * change a few channel values by one. On the map that is a field of spikes
 * hundreds of metres up and down (deck.gl issue 10400). Here the bytes in
 * the file are the bytes that come out.
 *
 * Handles what our tile set uses and its near relatives: 8-bit RGB or RGBA,
 * not interlaced. Anything else throws, and the caller falls back.
 */

export interface DecodedPng {
  width: number
  height: number
  /** 3 (RGB) or 4 (RGBA) */
  channels: number
  /** width x height x channels bytes, row by row from the top */
  data: Uint8Array
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]

export async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  // "deflate" is the zlib format PNG uses
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
  const stream = source.pipeThrough(
    new DecompressionStream("deflate") as unknown as ReadableWritablePair<
      Uint8Array,
      Uint8Array
    >
  )
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** Undo PNG's per-row filters in place; returns the pixels without them. */
export function unfilter(
  raw: Uint8Array,
  width: number,
  height: number,
  channels: number
): Uint8Array {
  const stride = width * channels
  if (raw.length < (stride + 1) * height)
    throw new Error("PNG: image data is too short")
  const out = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const src = y * (stride + 1) + 1
    const dst = y * stride
    const up = dst - stride
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? out[dst + i - channels] : 0
      const b = y > 0 ? out[up + i] : 0
      const c = y > 0 && i >= channels ? out[up + i - channels] : 0
      let predicted: number
      switch (filter) {
        case 0:
          predicted = 0
          break
        case 1:
          predicted = a
          break
        case 2:
          predicted = b
          break
        case 3:
          predicted = (a + b) >> 1
          break
        case 4: {
          // Paeth: whichever of left, up, up-left is nearest a + b - c
          const p = a + b - c
          const pa = Math.abs(p - a)
          const pb = Math.abs(p - b)
          const pc = Math.abs(p - c)
          predicted = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
          break
        }
        default:
          throw new Error(`PNG: unknown filter ${filter}`)
      }
      out[dst + i] = (raw[src + i] + predicted) & 255
    }
  }
  return out
}

export async function decodePng(bytes: Uint8Array): Promise<DecodedPng> {
  if (SIGNATURE.some((b, i) => bytes[i] !== b)) throw new Error("Not a PNG")
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let width = 0
  let height = 0
  let channels = 0
  const idat: Uint8Array[] = []
  let offset = 8
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset)
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    )
    const start = offset + 8
    if (type === "IHDR") {
      width = view.getUint32(start)
      height = view.getUint32(start + 4)
      const depth = bytes[start + 8]
      const colorType = bytes[start + 9]
      const interlace = bytes[start + 12]
      channels = colorType === 2 ? 3 : colorType === 6 ? 4 : 0
      if (depth !== 8 || !channels || interlace !== 0)
        throw new Error(
          `PNG: unsupported format (depth ${depth}, colour type ${colorType}, interlace ${interlace})`
        )
    } else if (type === "IDAT") {
      idat.push(bytes.subarray(start, start + length))
    } else if (type === "IEND") {
      break
    }
    offset = start + length + 4 // skip the CRC
  }
  if (!width || !height || idat.length === 0)
    throw new Error("PNG: no image data")
  let packed = idat[0]
  if (idat.length > 1) {
    packed = new Uint8Array(idat.reduce((n, part) => n + part.length, 0))
    let at = 0
    for (const part of idat) {
      packed.set(part, at)
      at += part.length
    }
  }
  const data = unfilter(await inflate(packed), width, height, channels)
  return { width, height, channels, data }
}
