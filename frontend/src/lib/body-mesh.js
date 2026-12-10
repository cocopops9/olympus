// A solid body from a flat drawing (components/body-gl.js draws it). The drawing's outline is
// "inflated": every point inside it is raised by how far it is from the outline, so a leg becomes a
// round column, the torso a broad rounded slab and the head a ball, and the front and back surfaces
// meet at the outline. Seen from any angle it is one closed solid with real side walls, not layers.
//
// Height grows with the square root of the distance to the outline. That gives each part a round
// cross-section that is steep at its edge (the side wall) and, because the root grows slowly, wide
// parts end up flatter than narrow ones, as bodies are: a leg about as deep as it is wide, the torso
// about half as deep as it is wide. Everything here works on a grid of cells over the drawing.

/** Fills the holes of a mask (1 inside): cells outside that the border cannot reach become inside. */
export function fillHoles(mask, gw, gh) {
  const out = Uint8Array.from(mask)
  const seen = new Uint8Array(gw * gh)
  const stack = []
  const push = i => { if (!seen[i] && !mask[i]) { seen[i] = 1; stack.push(i) } }
  for (let x = 0; x < gw; x++) { push(x); push((gh - 1) * gw + x) }
  for (let y = 0; y < gh; y++) { push(y * gw); push(y * gw + gw - 1) }
  while (stack.length) {
    const i = stack.pop()
    const x = i % gw, y = (i - x) / gw
    if (x > 0) push(i - 1)
    if (x < gw - 1) push(i + 1)
    if (y > 0) push(i - gw)
    if (y < gh - 1) push(i + gw)
  }
  for (let i = 0; i < out.length; i++) if (!mask[i] && !seen[i]) out[i] = 1
  return out
}

/** Distance in cells from each inside cell to the nearest outside cell (chamfer 3-4); 0 outside. */
export function distanceInside(mask, gw, gh) {
  const BIG = 1e9
  const d = new Float64Array(gw * gh)
  for (let i = 0; i < d.length; i++) d[i] = mask[i] ? BIG : 0
  const at = (x, y) => (x < 0 || y < 0 || x >= gw || y >= gh ? 0 : d[y * gw + x])
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = y * gw + x
    if (!d[i]) continue
    d[i] = Math.min(d[i], at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4)
  }
  for (let y = gh - 1; y >= 0; y--) for (let x = gw - 1; x >= 0; x--) {
    const i = y * gw + x
    if (!d[i]) continue
    d[i] = Math.min(d[i], at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4)
  }
  return Float64Array.from(d, v => v / 3)
}

/**
 * Height of the body's surface above its middle plane, in cells, for each cell of the mask.
 * `roundness` scales it (height = roundness x sqrt(distance)); `smooth` passes of a 3 x 3 average
 * inside the outline take out the crease the distance has along the middle of each part.
 */
export function inflate(mask, gw, gh, { roundness = 2.6, smooth = 3 } = {}) {
  const d = distanceInside(mask, gw, gh)
  let h = Float64Array.from(d, v => (v > 0 ? roundness * Math.sqrt(v) : 0))
  for (let pass = 0; pass < smooth; pass++) {
    const next = new Float64Array(h.length)
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const i = y * gw + x
      if (!mask[i]) continue
      let sum = 0, n = 0
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy
        if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) { n++; continue }
        sum += h[yy * gw + xx]; n++
      }
      // Never below what the edge needs, so the side wall stays a wall and does not slump.
      next[i] = Math.max(sum / n, roundness * 0.75)
    }
    h = next
  }
  return h
}

/**
 * The mesh of one surface of the body, for a mask `gw` x `gh` cells over a drawing `aspect` wide and
 * 1 tall (y up, centred on 0). Each vertex is [x, y, z, dz/dx, dz/dy]; the front surface is at +z,
 * and the back one is the same mesh at -z (components/body-gl.js flips it). Cells with any corner
 * inside the outline are kept, so the surface comes down to z = 0 just outside it: the two surfaces
 * meet there and close the solid. `depth` is the deepest z, in the drawing's units.
 */
export function buildBodyMesh(rawMask, gw, gh, aspect, options) {
  const mask = fillHoles(rawMask, gw, gh)
  const h = inflate(mask, gw, gh, options)
  const cell = aspect / (gw - 1)
  const keep = new Uint8Array(gw * gh)
  const cells = []
  for (let y = 0; y < gh - 1; y++) for (let x = 0; x < gw - 1; x++) {
    const i = y * gw + x
    if (mask[i] || mask[i + 1] || mask[i + gw] || mask[i + gw + 1]) {
      cells.push(i)
      keep[i] = keep[i + 1] = keep[i + gw] = keep[i + gw + 1] = 1
    }
  }
  const index = new Int32Array(gw * gh).fill(-1)
  const vertices = []
  let depth = 0
  const hAt = (x, y) => (x < 0 || y < 0 || x >= gw || y >= gh ? 0 : h[y * gw + x])
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = y * gw + x
    if (!keep[i]) continue
    index[i] = vertices.length / 5
    const z = h[i] * cell
    depth = Math.max(depth, z)
    // h and x are both in cells, so the slope needs no scaling; y grows downwards on the grid.
    vertices.push(-aspect / 2 + x * cell, 0.5 - y * cell, z, (hAt(x + 1, y) - hAt(x - 1, y)) / 2, -(hAt(x, y + 1) - hAt(x, y - 1)) / 2)
  }
  const count = vertices.length / 5
  const indices = new (count > 65535 ? Uint32Array : Uint16Array)(cells.length * 6)
  cells.forEach((i, k) => {
    const a = index[i], b = index[i + 1], c = index[i + gw], d = index[i + gw + 1]
    indices.set([a, c, b, b, c, d], k * 6)
  })
  return { vertices: Float32Array.from(vertices), indices, depth, count }
}

/** The grid for a drawing `aspect` wide and 1 tall with `gw` columns: square cells. */
export const gridRows = (gw, aspect) => Math.round((gw - 1) / aspect) + 1
