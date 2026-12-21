/**
 * RTIN terrain meshing (right-triangulated irregular network): turns a
 * (2^k + 1)-square height grid into a triangle mesh within a height error.
 *
 * A TypeScript port of @mapbox/martini 0.2.0 (ISC licence, (c) 2019 Mapbox).
 * Ported rather than imported so the terrain worker carries no loader
 * framework, and so one tile can be meshed at whatever error suits it.
 */
export class Martini {
  readonly gridSize: number
  private readonly numTriangles: number
  private readonly numParentTriangles: number
  private readonly indices: Uint32Array
  private readonly coords: Uint16Array

  constructor(gridSize = 257) {
    this.gridSize = gridSize
    const tileSize = gridSize - 1
    if (tileSize & (tileSize - 1))
      throw new Error(`Expected grid size to be 2^n+1, got ${gridSize}.`)

    this.numTriangles = tileSize * tileSize * 2 - 2
    this.numParentTriangles = this.numTriangles - tileSize * tileSize
    this.indices = new Uint32Array(gridSize * gridSize)

    // Coordinates of every possible triangle, by its place in the implicit
    // binary tree
    this.coords = new Uint16Array(this.numTriangles * 4)
    for (let i = 0; i < this.numTriangles; i++) {
      let id = i + 2
      let ax = 0
      let ay = 0
      let bx = 0
      let by = 0
      let cx = 0
      let cy = 0
      if (id & 1) {
        bx = by = cx = tileSize // bottom-left triangle
      } else {
        ax = ay = cy = tileSize // top-right triangle
      }
      while ((id >>= 1) > 1) {
        const mx = (ax + bx) >> 1
        const my = (ay + by) >> 1
        if (id & 1) {
          // left half
          bx = ax
          by = ay
          ax = cx
          ay = cy
        } else {
          // right half
          ax = bx
          ay = by
          bx = cx
          by = cy
        }
        cx = mx
        cy = my
      }
      const k = i * 4
      this.coords[k] = ax
      this.coords[k + 1] = ay
      this.coords[k + 2] = bx
      this.coords[k + 3] = by
    }
  }

  /** Height error of every grid point, were its triangle left unsplit. */
  errors(terrain: Float32Array): Float32Array {
    const { numTriangles, numParentTriangles, coords, gridSize: size } = this
    if (terrain.length !== size * size)
      throw new Error(`Expected a ${size} x ${size} height grid.`)
    const errors = new Float32Array(terrain.length)

    // From the smallest triangles up, so parents can take their children's
    // error
    for (let i = numTriangles - 1; i >= 0; i--) {
      const k = i * 4
      const ax = coords[k]
      const ay = coords[k + 1]
      const bx = coords[k + 2]
      const by = coords[k + 3]
      const mx = (ax + bx) >> 1
      const my = (ay + by) >> 1
      const cx = mx + my - ay
      const cy = my + ax - mx

      // error in the middle of the long edge
      const interpolated = (terrain[ay * size + ax] + terrain[by * size + bx]) / 2
      const middle = my * size + mx
      const middleError = Math.abs(interpolated - terrain[middle])
      errors[middle] = Math.max(errors[middle], middleError)

      if (i < numParentTriangles) {
        const left = ((ay + cy) >> 1) * size + ((ax + cx) >> 1)
        const right = ((by + cy) >> 1) * size + ((bx + cx) >> 1)
        errors[middle] = Math.max(errors[middle], errors[left], errors[right])
      }
    }
    return errors
  }

  /**
   * The mesh for an error map: `vertices` are grid x, y pairs, `triangles`
   * index them. No triangle's short sides are longer than `maxLeg` grid
   * cells, however flat the ground.
   */
  mesh(errors: Float32Array, maxError: number, maxLeg = Infinity) {
    const { gridSize: size, indices } = this
    const max = size - 1
    let numVertices = 0
    let numTriangles = 0
    // which grid points are used, and their vertex number
    indices.fill(0)

    const count = (
      ax: number,
      ay: number,
      bx: number,
      by: number,
      cx: number,
      cy: number
    ) => {
      const mx = (ax + bx) >> 1
      const my = (ay + by) >> 1
      const leg = Math.abs(ax - cx) + Math.abs(ay - cy)
      if (leg > 1 && (errors[my * size + mx] > maxError || leg > maxLeg)) {
        count(cx, cy, ax, ay, mx, my)
        count(bx, by, cx, cy, mx, my)
      } else {
        indices[ay * size + ax] = indices[ay * size + ax] || ++numVertices
        indices[by * size + bx] = indices[by * size + bx] || ++numVertices
        indices[cy * size + cx] = indices[cy * size + cx] || ++numVertices
        numTriangles++
      }
    }
    count(0, 0, max, max, max, 0)
    count(max, max, 0, 0, 0, max)

    const vertices = new Uint16Array(numVertices * 2)
    const triangles = new Uint32Array(numTriangles * 3)
    let t = 0

    const emit = (
      ax: number,
      ay: number,
      bx: number,
      by: number,
      cx: number,
      cy: number
    ) => {
      const mx = (ax + bx) >> 1
      const my = (ay + by) >> 1
      const leg = Math.abs(ax - cx) + Math.abs(ay - cy)
      if (leg > 1 && (errors[my * size + mx] > maxError || leg > maxLeg)) {
        emit(cx, cy, ax, ay, mx, my)
        emit(bx, by, cx, cy, mx, my)
      } else {
        const a = indices[ay * size + ax] - 1
        const b = indices[by * size + bx] - 1
        const c = indices[cy * size + cx] - 1
        vertices[2 * a] = ax
        vertices[2 * a + 1] = ay
        vertices[2 * b] = bx
        vertices[2 * b + 1] = by
        vertices[2 * c] = cx
        vertices[2 * c + 1] = cy
        triangles[t++] = a
        triangles[t++] = b
        triangles[t++] = c
      }
    }
    emit(0, 0, max, max, max, 0)
    emit(max, max, 0, 0, 0, max)

    return { vertices, triangles }
  }
}
