import { describe, it, expect } from 'vitest'
import { missingFromCopy, preResetOffered } from './pre-reset.js'

const copy = { at: 1, resetAt: 2, workouts: 3, state: {
  workouts: [{ id: 'iw1', d: '2026-10-01' }, { id: 'iw2', d: '2026-10-02' }, { id: 'mw3', d: '2026-11-30' }],
  routines: [{ id: 'r1', name: 'Push' }],
} }

describe('pre-reset copy', () => {
  it('counts what the reset deleted and the profile still lacks', () => {
    expect(missingFromCopy({ workouts: [], routines: [] }, copy)).toEqual({ workouts: 3, routines: 1 })
    expect(preResetOffered({ workouts: [], routines: [] }, copy)).toBe(true)
  })

  it('a workout logged after the reset does not count as brought back', () => {
    expect(missingFromCopy({ workouts: [{ id: 'new1' }], routines: [] }, copy).workouts).toBe(3)
  })

  it('a re-import with the same ids brings entries back: only the rest is offered', () => {
    const S = { workouts: [{ id: 'iw1' }, { id: 'iw2' }], routines: [] }
    expect(missingFromCopy(S, copy)).toEqual({ workouts: 1, routines: 1 })
  })

  it('nothing is offered once everything is back, or with no copy kept', () => {
    expect(preResetOffered({ workouts: copy.state.workouts, routines: copy.state.routines }, copy)).toBe(false)
    expect(preResetOffered({ workouts: [] }, null)).toBe(false)
    expect(preResetOffered({ workouts: [] }, { state: null })).toBe(false)
    expect(missingFromCopy({}, { state: { workouts: [null, { d: 'no id' }] } })).toEqual({ workouts: 0, routines: 0 })
  })
})
