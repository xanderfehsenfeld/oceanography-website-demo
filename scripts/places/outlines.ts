/**
 * Smooth outlines of the regions of a grid. Neighbours share their border
 * exactly: it is traced once along the cells' edges, then smoothed the same
 * way from either side, between the points where three regions meet.
 */

export type Point = [number, number]

export interface Shape {
  value: number
  /** The outline, then its holes */
  rings: Point[][]
}

export interface Border {
  /** The regions on either side */
  between: [number, number]
  line: Point[]
}

/** How a border is smoothed, in cells; null for one nobody sees */
export type Smoothing = (a: number, b: number) => number | null

/** Douglas-Peucker: leaves out points within `tolerance` of the line */
export function simplify(points: Point[], tolerance: number): Point[] {
  const keep = new Uint8Array(points.length)
  keep[0] = keep[points.length - 1] = 1
  const spans = [[0, points.length - 1]]
  while (spans.length) {
    const [from, to] = spans.pop()!
    const [ax, ay] = points[from]
    const dx = points[to][0] - ax
    const dy = points[to][1] - ay
    const length = Math.hypot(dx, dy)
    let furthest = 0
    let at = -1
    for (let i = from + 1; i < to; i++) {
      const x = points[i][0] - ax
      const y = points[i][1] - ay
      const distance = length
        ? Math.abs(x * dy - y * dx) / length
        : Math.hypot(x, y)
      if (distance > furthest) [furthest, at] = [distance, i]
    }
    if (furthest <= tolerance) continue
    keep[at] = 1
    spans.push([from, at], [at, to])
  }
  return points.filter((_, i) => keep[i])
}

/** Chaikin's corner cutting; the ends stay where they are */
export function roundCorners(points: Point[], rounds: number): Point[] {
  for (let round = 0; round < rounds; round++) {
    const next: Point[] = [points[0]]
    for (let i = 0; i + 1 < points.length; i++) {
      const [[ax, ay], [bx, by]] = [points[i], points[i + 1]]
      next.push(
        [ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25],
        [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]
      )
    }
    next.push(points[points.length - 1])
    points = next
  }
  return points
}

function smooth(points: Point[], tolerance: number | null): Point[] {
  if (tolerance === null) return simplify(points, 3)
  // The middles of the cells' edges: a staircase becomes a slope
  const middles = points
    .slice(1)
    .map(([x, y], i): Point => [(x + points[i][0]) / 2, (y + points[i][1]) / 2])
  const line = [points[0], ...middles, points[points.length - 1]]
  return simplify(roundCorners(simplify(line, tolerance), 3), 0.1)
}

/** Each connected patch of equal cells numbered from 1; 0 stays 0 */
export function patches(cells: Uint16Array, cols: number) {
  const ids = new Int32Array(cells.length)
  const sizes = [0]
  const stack: number[] = []
  for (let start = 0; start < cells.length; start++) {
    if (!cells[start] || ids[start]) continue
    const id = sizes.length
    let size = 0
    ids[start] = id
    stack.push(start)
    while (stack.length) {
      const at = stack.pop()!
      size++
      const c = at % cols
      for (const to of [
        at - cols,
        at + cols,
        c > 0 ? at - 1 : -1,
        c < cols - 1 ? at + 1 : -1,
      ])
        if (
          to >= 0 &&
          to < cells.length &&
          !ids[to] &&
          cells[to] === cells[at]
        ) {
          ids[to] = id
          stack.push(to)
        }
    }
    sizes.push(size)
  }
  return { ids, sizes }
}

// Right, down, left, up
const DX = [1, 0, -1, 0]
const DY = [0, 1, 0, -1]

export function traceOutlines(
  cells: Uint16Array,
  cols: number,
  rows: number,
  smoothing: Smoothing
): { shapes: Shape[]; borders: Border[] } {
  const { ids, sizes } = patches(cells, cols)
  const idAt = (c: number, r: number) =>
    c >= 0 && r >= 0 && c < cols && r < rows ? ids[r * cols + c] : 0
  const cellAt = (c: number, r: number) =>
    c >= 0 && r >= 0 && c < cols && r < rows ? cells[r * cols + c] : 0
  /** Whether three or more patches meet at a corner */
  const isNode = (x: number, y: number) => {
    const around = [
      idAt(x - 1, y - 1),
      idAt(x, y - 1),
      idAt(x, y),
      idAt(x - 1, y),
    ]
    return around.filter((id, i) => id !== around[(i + 1) % 4]).length > 2
  }

  const rings: { rings: Point[][]; value: number; areas: number[] }[] =
    sizes.map(() => ({ rings: [], value: 0, areas: [] }))
  const borders: Border[] = []
  const seen = new Uint8Array(cells.length)

  for (let start = 0; start < cells.length; start++) {
    const id = ids[start]
    const [c0, r0] = [start % cols, Math.floor(start / cols)]
    if (!id || seen[start] || idAt(c0, r0 - 1) === id) continue

    // Along the cells' edges with the patch on the right-hand side
    const ring: Point[] = []
    const left: number[] = []
    let [x, y, dir] = [c0, r0, 0]
    do {
      if (dir === 0) seen[y * cols + x] = 1
      ring.push([x, y])
      // The cell on the left of this edge
      left.push(
        cellAt(
          x + (dir === 1 ? 0 : dir === 0 ? 0 : -1),
          y + (dir === 2 ? 0 : dir === 1 ? 0 : -1)
        )
      )
      x += DX[dir]
      y += DY[dir]
      // The two cells ahead of the corner, on either side
      const right = idAt(
        x + (dir === 0 || dir === 3 ? 0 : -1),
        y + (dir === 0 || dir === 1 ? 0 : -1)
      )
      const other = idAt(
        x + (dir === 0 || dir === 1 ? 0 : -1),
        y + (dir === 1 || dir === 2 ? 0 : -1)
      )
      if (right !== id) dir = (dir + 1) % 4
      else if (other === id) dir = (dir + 3) % 4
    } while (x !== c0 || y !== r0 || dir !== 0)

    // Cut where patches meet; a ring without such a point, at its first
    // corner in reading order, which is the same from the other side
    const n = ring.length
    let cuts = ring.flatMap(([px, py], i) => (isNode(px, py) ? [i] : []))
    if (!cuts.length)
      cuts = [
        ring.reduce(
          (best, [px, py], i) =>
            py < ring[best][1] || (py === ring[best][1] && px < ring[best][0])
              ? i
              : best,
          0
        ),
      ]
    const outline: Point[] = []
    const value = cells[start]
    cuts.forEach((from, k) => {
      const to = cuts[(k + 1) % cuts.length]
      const length = (to - from + n) % n || n
      const piece = Array.from(
        { length: length + 1 },
        (_, i) => ring[(from + i) % n]
      )
      // The other side walks it the other way: smooth it in one direction
      const [first, last] = [piece[0], piece[length]]
      const [second, beforeLast] = [piece[1], piece[length - 1]]
      const order =
        first[1] - last[1] ||
        first[0] - last[0] ||
        second[1] - beforeLast[1] ||
        second[0] - beforeLast[0]
      const neighbour = left[from]
      const tolerance = neighbour ? smoothing(value, neighbour) : null
      const line = order > 0 ? piece.toReversed() : piece
      const smoothed = smooth(line, tolerance)
      if (neighbour > value)
        borders.push({ between: [value, neighbour], line: smoothed })
      outline.push(
        ...(order > 0 ? smoothed.toReversed() : smoothed).slice(0, -1)
      )
    })
    if (outline.length < 3) continue
    const area = outline.reduce((sum, [ax, ay], i) => {
      const [bx, by] = outline[(i + 1) % outline.length]
      return sum + ax * by - bx * ay
    }, 0)
    rings[id].value = value
    rings[id].rings.push(outline)
    rings[id].areas.push(Math.abs(area))
  }

  return {
    borders,
    shapes: rings.flatMap(({ rings, value, areas }) => {
      if (!rings.length) return []
      const outer = areas.indexOf(Math.max(...areas))
      return [
        {
          value,
          rings: [rings[outer], ...rings.filter((_, i) => i !== outer)],
        },
      ]
    }),
  }
}
