// What Today's widgets claim (lib/today-widgets.js).
import { describe, expect, it } from 'vitest'
import { MAJOR_MUSCLES, readinessOf, sparkPoints, weightDelta } from './today-widgets.js'

describe('readinessOf', () => {
  it('nothing trained: all ready, nothing sore, and says nothing was trained', () => {
    expect(readinessOf({})).toEqual({ pct: 100, sorest: null, trained: false })
    expect(readinessOf(undefined)).toEqual({ pct: 100, sorest: null, trained: false })
  })
  it('counts the major muscles that are ready and names the most fatigued one', () => {
    const f = Object.fromEntries(MAJOR_MUSCLES.map(m => [m, 0.1]))
    f.quadriceps = 0.9; f.hamstring = 0.7; f.chest = 0.3   // two fatigued, one recovering
    expect(readinessOf(f)).toEqual({ pct: 70, sorest: 'quadriceps', trained: true })
  })
  it('a muscle only recovering is not called sore', () => {
    expect(readinessOf({ chest: 0.4 })).toEqual({ pct: 90, sorest: null, trained: true })
  })
  it('ignores the small muscles and junk values', () => {
    expect(readinessOf({ neck: 0.9, tibialis: 0.9, chest: 'x', biceps: -1 })).toEqual({ pct: 100, sorest: null, trained: false })
  })
})

describe('weightDelta', () => {
  const bw = (...pairs) => pairs.map(([d, w]) => ({ d, w }))
  it('compares the latest with the last weigh-in a week or more before it', () => {
    expect(weightDelta(bw(['2026-11-20', 80], ['2026-11-25', 79.6], ['2026-11-26', 79.4], ['2026-12-02', 78.8]))).toBe(-0.8)
  })
  it('falls back on the first weigh-in when none is a week old', () => {
    expect(weightDelta(bw(['2026-11-30', 78.2], ['2026-12-02', 78.7]))).toBe(0.5)
  })
  it('is null with too few weigh-ins or no movement', () => {
    expect(weightDelta(bw(['2026-12-02', 78]))).toBeNull()
    expect(weightDelta([])).toBeNull()
    expect(weightDelta(bw(['2026-11-01', 78], ['2026-12-02', 78]))).toBeNull()
  })
})

describe('sparkPoints', () => {
  it('puts the heaviest at the top and spreads the points across the box', () => {
    expect(sparkPoints([80, 79, 78], 100, 20, 0)).toBe('0,0 50,10 100,20')
  })
  it('draws one value as a flat line and nothing as nothing', () => {
    expect(sparkPoints([78], 100, 20, 0)).toBe('0,10 100,10')
    expect(sparkPoints([], 100, 20)).toBe('')
  })
})
