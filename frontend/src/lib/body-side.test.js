import { describe, expect, it } from 'vitest'
import paths from './body-paths.js'
import { BACK, BODY_DEPTH, BODY_SECTIONS, FRONT, bodyLight, bodyStrips, HINT_OPENS, angleForSide, dragDegrees, restAngle, sideFor, sideOfAngle, sidesOf, turnHintDue, turnRadius, withBodyTurned, withTurnHintShown } from './body-side.js'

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

describe('bodyStrips', () => {
  const strips = bodyStrips()
  const rad = deg => deg * Math.PI / 180
  const endOf = s => [s.left + s.width, s.z - s.stretch * s.width * Math.sin(rad(s.angle))]

  it('covers the drawing edge to edge, in order, without gaps', () => {
    expect(strips).toHaveLength(19)
    expect(strips[0].left).toBe(0)
    strips.slice(1).forEach((s, k) => expect(s.left).toBeCloseTo(strips[k].left + strips[k].width, 10))
    expect(endOf(strips.at(-1))[0]).toBeCloseTo(1, 10)
  })

  it('seen from the front, each strip covers exactly its piece of the flat drawing', () => {
    strips.forEach(s => expect(s.stretch * s.width * Math.cos(rad(s.angle))).toBeCloseTo(s.width, 10))
  })

  it('joins up within each solid, and every solid meets the axis plane at its sides', () => {
    let k = 0
    for (const section of BODY_SECTIONS) {
      const own = strips.slice(k, k + section.strips)
      own.slice(1).forEach((s, i) => expect(s.z).toBeCloseTo(endOf(own[i])[1], 10))
      expect(own[0].z).toBeCloseTo(-BODY_DEPTH, 6)
      expect(endOf(own.at(-1))[1]).toBeCloseTo(-BODY_DEPTH, 6)
      k += section.strips
    }
  })

  it('puts the front of the chest at 0, the arms behind it, and is symmetric', () => {
    expect(Math.max(...strips.map(s => s.z))).toBeLessThanOrEqual(1e-9)
    const middle = strips[9]
    expect(middle.z + endOf(middle)[1]).toBeCloseTo(2 * (BODY_DEPTH * Math.sqrt(1 - (0.02 / 0.18) ** 2) - BODY_DEPTH), 10)
    strips.forEach((s, k) => expect(s.angle).toBeCloseTo(-strips[18 - k].angle, 4))
    expect(strips[5].angle).toBeLessThan(-45)       // the chest's outer strips face sideways
  })
})

describe('bodyLight', () => {
  it('is about full facing the viewer, brighter towards the light, dimmer away from it', () => {
    expect(bodyLight(0)).toBeCloseTo(1, 1)
    expect(bodyLight(-40)).toBeGreaterThan(bodyLight(0))
    expect(bodyLight(60)).toBeLessThan(bodyLight(0))
    expect(bodyLight(150)).toBe(0.6)
  })
})
