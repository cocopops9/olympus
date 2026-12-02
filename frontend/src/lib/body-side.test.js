import { describe, expect, it } from 'vitest'
import paths from './body-paths.js'
import { BACK, FRONT, sideFor, sidesOf } from './body-side.js'

describe('body sides', () => {
  for (const body of ['male', 'female']) {
    const g = paths[body]
    it(`${body}: front-only, back-only and two-sided muscles`, () => {
      expect(sidesOf(g, 'chest')).toEqual([FRONT])
      expect(sidesOf(g, 'hamstring')).toEqual([BACK])
      expect(sidesOf(g, 'gluteal')).toEqual([BACK])
      expect(sidesOf(g, 'deltoids')).toEqual([FRONT, BACK])
    })
    it(`${body}: turns round only for a muscle the current side cannot show`, () => {
      expect(sideFor(g, 'hamstring', FRONT)).toBe(BACK)
      expect(sideFor(g, 'abs', BACK)).toBe(FRONT)
      expect(sideFor(g, 'deltoids', BACK)).toBe(BACK)
      expect(sideFor(g, 'deltoids', FRONT)).toBe(FRONT)
    })
  }
  it('keeps the side for no muscle, an unknown one, or no geometry yet', () => {
    expect(sideFor(paths.male, null, BACK)).toBe(BACK)
    expect(sideFor(paths.male, 'wings', FRONT)).toBe(FRONT)
    expect(sideFor(null, 'chest', BACK)).toBe(BACK)
  })
})
