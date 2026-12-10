import { describe, expect, it } from 'vitest'
import { buildBodyMesh, distanceInside, fillHoles, gridRows, inflate } from './body-mesh.js'

// A mask from a predicate over cell coordinates.
const maskOf = (gw, gh, inside) => {
  const m = new Uint8Array(gw * gh)
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) m[y * gw + x] = inside(x, y) ? 1 : 0
  return m
}

describe('fillHoles', () => {
  it('fills a hole inside a shape but not a gap open to the border', () => {
    const ring = maskOf(9, 9, (x, y) => x >= 1 && x <= 7 && y >= 1 && y <= 7 && !(x === 4 && y === 4))
    expect(fillHoles(ring, 9, 9)[4 * 9 + 4]).toBe(1)
    const legs = maskOf(9, 9, (x, y) => x >= 1 && x <= 7 && y >= 1 && !(x === 4 && y >= 5))
    expect(fillHoles(legs, 9, 9)[7 * 9 + 4]).toBe(0)
  })
})

describe('distanceInside', () => {
  it('is 0 outside, about 1 on the edge and grows towards the middle', () => {
    const d = distanceInside(maskOf(21, 21, (x, y) => x >= 2 && x <= 18 && y >= 2 && y <= 18), 21, 21)
    expect(d[0]).toBe(0)
    expect(d[2 * 21 + 10]).toBeCloseTo(1)
    expect(d[10 * 21 + 10]).toBeCloseTo(9)
  })
})

describe('inflate', () => {
  const gw = 61, gh = 61
  const bar = half => maskOf(gw, gh, x => Math.abs(x - 30) <= half)     // a vertical limb
  const middle = h => h[30 * gw + 30]

  it('raises a part most along its middle and keeps a wall at its edge', () => {
    const h = inflate(bar(8), gw, gh)
    expect(middle(h)).toBeGreaterThan(h[30 * gw + 22])
    expect(h[30 * gw + 22]).toBeGreaterThanOrEqual(2.6 * 0.75)          // the side wall
    expect(h[30 * gw + 20]).toBe(0)                                      // outside
    expect(h[30 * gw + 30 - 4]).toBeCloseTo(h[30 * gw + 30 + 4], 6)      // symmetric
  })

  it('makes narrow parts round and wide parts flatter, like a limb against a torso', () => {
    const limb = middle(inflate(bar(5), gw, gh)) / 5
    const torso = middle(inflate(bar(20), gw, gh)) / 20
    expect(limb).toBeGreaterThan(0.8)                                    // about as deep as wide
    expect(torso).toBeLessThan(0.65)                                     // flatter
    expect(torso).toBeGreaterThan(0.35)
  })
})

describe('buildBodyMesh', () => {
  const aspect = 0.5
  const gw = 31, gh = gridRows(gw, aspect)
  const mesh = buildBodyMesh(maskOf(gw, gh, (x, y) => (x - 15) ** 2 + (y - gh / 2) ** 2 < 100), gw, gh, aspect)
  const vertex = k => Array.from(mesh.vertices.slice(k * 5, k * 5 + 5))

  it('has square cells spanning the drawing: aspect wide, 1 tall', () => {
    expect((gh - 1) * aspect / (gw - 1)).toBeCloseTo(1, 1)
  })

  it('keeps only the cells round the shape, with every index pointing at a vertex', () => {
    expect(mesh.count).toBeLessThan(gw * gh / 2)
    expect(Math.max(...mesh.indices)).toBeLessThan(mesh.count)
    expect(mesh.indices.length % 3).toBe(0)
  })

  it('lies inside the drawing, comes down to 0 just outside the outline and is deepest in the middle', () => {
    const vs = Array.from({ length: mesh.count }, (_, k) => vertex(k))
    vs.forEach(([x, y, z]) => {
      expect(Math.abs(x)).toBeLessThanOrEqual(aspect / 2 + 1e-9)
      expect(Math.abs(y)).toBeLessThanOrEqual(0.5 + 0.02)
      expect(z).toBeGreaterThanOrEqual(0)
    })
    expect(vs.some(([, , z]) => z === 0)).toBe(true)
    const deepest = vs.reduce((a, b) => (b[2] > a[2] ? b : a))
    expect(Math.abs(deepest[0])).toBeLessThan(0.05)
    expect(deepest[2]).toBeCloseTo(mesh.depth)
  })
})
