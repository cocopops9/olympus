import { describe, expect, it } from 'vitest'
import paths from './body-paths.js'
import { BACK, FRONT, HINT_OPENS, angleForSide, atRest, dragDegrees, restAngle, sideFor, sideOfAngle, sidesOf, turnHintDue, turnRadius, withBodyTurned, withTurnHintShown } from './body-side.js'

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

describe('turning the body', () => {
  it('turns as a cylinder: a drag of one radius is one radian', () => {
    expect(dragDegrees(turnRadius(300), 300)).toBeCloseTo(180 / Math.PI)
    expect(dragDegrees(-90, 300)).toBeCloseTo(-dragDegrees(90, 300))
    // About the stage's width turns it half round on a phone.
    expect(dragDegrees(272, 272)).toBeGreaterThan(170)
  })
  it('even multiples of 180 show the front, odd ones the back, either way round', () => {
    expect(sideOfAngle(0)).toBe(FRONT)
    expect(sideOfAngle(180)).toBe(BACK)
    expect(sideOfAngle(-180)).toBe(BACK)
    expect(sideOfAngle(360)).toBe(FRONT)
    expect(sideOfAngle(-540)).toBe(BACK)
  })
  it('a slow release rests on the nearest side; a flick carries on to the next', () => {
    expect(restAngle(80)).toBe(0)
    expect(restAngle(100)).toBe(180)
    expect(restAngle(-100)).toBe(-180)
    expect(restAngle(40, 0.5)).toBe(180)   // 40 + 0.5 * 160 = 120
    expect(restAngle(40, -0.1)).toBe(0)
    expect(restAngle(10, 50)).toBe(180)    // however hard the flick, one more side at most
    expect(restAngle(-10, -50)).toBe(-180)
  })
  it('the control turns the short way to the side asked for', () => {
    expect(angleForSide(0, BACK)).toBe(180)
    expect(angleForSide(0, FRONT)).toBe(0)
    expect(angleForSide(180, FRONT)).toBe(360)
    expect(angleForSide(-180, FRONT)).toBe(0)
    expect(angleForSide(-150, BACK)).toBe(-180)    // part-way round: finishes the way it was going
    expect(angleForSide(360, BACK)).toBe(540)
  })
})

describe('when the body is at rest', () => {
  it('is at rest on every multiple of 180 degrees, either way round, and within a quarter degree of one', () => {
    for (const angle of [0, 180, -180, 360, 540, -720, 0.2, 179.8, -360.2]) expect(atRest(angle)).toBe(true)
  })
  it('is turning anywhere else, including the settle overshooting past a side', () => {
    for (const angle of [0.3, 1, 45, 90, 135, 179.5, 182, -2, 361]) expect(atRest(angle)).toBe(false)
  })
})

describe('the finger hint', () => {
  it(`plays on the first ${HINT_OPENS} opens, then stops`, () => {
    let hints = {}
    for (let i = 0; i < HINT_OPENS; i++) {
      expect(turnHintDue(hints)).toBe(true)
      hints = withTurnHintShown(hints)
    }
    expect(turnHintDue(hints)).toBe(false)
  })
  it('stops at once when the body has been turned by hand', () => {
    expect(turnHintDue(withBodyTurned({}))).toBe(false)
    expect(turnHintDue(withBodyTurned({ bodyTurnHints: 1 }))).toBe(false)
  })
  it('keeps the other hints', () => {
    expect(withTurnHintShown({ swipeSets: true })).toEqual({ swipeSets: true, bodyTurnHints: 1 })
    expect(withBodyTurned({ swipeSets: true })).toEqual({ swipeSets: true, bodyTurned: true })
  })
})
