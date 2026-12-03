import { describe, expect, it } from 'vitest'
import { durationCheck, expectedSessionSec, expectedMinutes, setWorkSec, SEC_PER_REP, MIN_SET_SEC } from './duration-check.js'

const done = (r = 10, extra = {}) => ({ w: 60, r, done: true, ...extra })
const open = (r = 10) => ({ w: 60, r, done: false })
const entry = (sets, extra = {}) => ({ id: 'bench', sets, ...extra })
const MIN = 60000

// Five exercises of three sets of ten at the default 90 s rest: 15 sets of 30 s and 14 rests.
const fiveByThree = () => Array.from({ length: 5 }, () => entry([done(), done(), done()]))
const FIVE_BY_THREE_SEC = 15 * 10 * SEC_PER_REP + 14 * 90

describe('setWorkSec', () => {
  it('times reps, with the set-up floor for a tiny set', () => {
    expect(setWorkSec(done(10))).toBe(30)
    expect(setWorkSec(done(1))).toBe(MIN_SET_SEC)
  })
  it('takes a cardio row its minutes and a hold its seconds', () => {
    expect(setWorkSec({ min: 30, done: true })).toBe(1800)
    expect(setWorkSec({ sec: 45, done: true })).toBe(45)
  })
  it('counts each done side of a per-side set once', () => {
    const set = { sides: { L: { r: 10, done: true }, R: { r: 10, done: true } } }
    expect(setWorkSec(set)).toBe(60)
    expect(setWorkSec({ sides: { L: { r: 10, done: true }, R: { r: 10, done: false } } })).toBe(30)
  })
  it('adds a drop set its drops and a rest-pause set its short rests, not its reps twice', () => {
    expect(setWorkSec(done(10, { type: 'dropset', drops: [{ w: 50, r: 8 }] }))).toBe(30 + 24 + 15)
    expect(setWorkSec(done(15, { type: 'restpause', clusters: [{ r: 8 }, { r: 4, restSec: 15 }, { r: 3, restSec: 15 }] }))).toBe(45 + 30)
  })
  it('gives an unticked set nothing', () => {
    expect(setWorkSec(open())).toBe(0)
  })
})

describe('expectedSessionSec', () => {
  it('adds work and the rest after every set but the last', () => {
    expect(expectedSessionSec(fiveByThree(), 90)).toEqual({ sec: FIVE_BY_THREE_SEC, sets: 15 })
  })
  it('counts only ticked sets', () => {
    expect(expectedSessionSec([entry([done(), open(), open()])], 90)).toEqual({ sec: 30, sets: 1 })
  })
  it('uses an exercise its own rest', () => {
    expect(expectedSessionSec([entry([done(), done()], { target: { restSec: 180 } })], 90).sec).toBe(60 + 180)
  })
  it('stands the default rest in for a rest timer turned off', () => {
    expect(expectedSessionSec([entry([done(), done()])], 0).sec).toBe(60 + 90)
  })
  it('rests a superset once a round, with a short switch between its exercises', () => {
    const a = entry([done(), done(), done()], { sg: 'x' })
    const b = entry([done(), done(), done()], { sg: 'x' })
    // 6 sets of 30 s, 3 switches of 15 s, 2 rests of 120 s between the 3 rounds.
    expect(expectedSessionSec([a, b], 120).sec).toBe(180 + 45 + 240)
  })
  it('rests a warm-up ramp set less than a work set', () => {
    const e = entry([done(5, { phase: 'warmup' }), done()])
    expect(expectedSessionSec([e], 180).sec).toBe(15 + 30 + 60)
  })
})

describe('durationCheck', () => {
  const A = (entries, extra = {}) => ({ start: 0, entries, ...extra })

  it('passes a session trained at its planned pace', () => {
    expect(durationCheck(A(fiveByThree()), 29 * MIN, 90).status).toBe('ok')
  })
  it('passes a lifter who cuts every rest in half', () => {
    const halved = 15 * 30 + 14 * 45
    expect(durationCheck(A(fiveByThree()), halved * 1000, 90).status).toBe('ok')
  })
  it('flags a session logged afterwards: fifteen sets in three minutes', () => {
    const v = durationCheck(A(fiveByThree()), 3 * MIN, 90)
    expect(v.status).toBe('short')
    expect(expectedMinutes(v.expectedSec)).toBe(29)
  })
  it('passes a long but believable session, and flags a clock left running', () => {
    expect(durationCheck(A(fiveByThree()), 120 * MIN, 90).status).toBe('ok')
    expect(durationCheck(A(fiveByThree()), 140 * MIN, 90).status).toBe('long')
    expect(durationCheck(A([entry([done()])]), 3 * 60 * MIN, 90).status).toBe('long')
  })
  it('leaves a tiny session alone, however quick', () => {
    expect(durationCheck(A([entry([done(), done()])]), 20000, 90).status).toBe('ok')
  })
  it('says nothing before the first set', () => {
    expect(durationCheck(A([entry([open(), open()])]), 4 * 60 * MIN, 90).status).toBe('ok')
  })
  it('says nothing once the athlete confirmed the time, or with no running clock', () => {
    expect(durationCheck(A(fiveByThree(), { clockOk: true }), 3 * MIN, 90).status).toBe('ok')
    expect(durationCheck(A(fiveByThree(), { backfill: { durationMin: 60 } }), 3 * MIN, 90).status).toBe('ok')
    expect(durationCheck(A(fiveByThree(), { editingWorkoutId: 7 }), 3 * MIN, 90).status).toBe('ok')
  })
  it('does not flag a long cardio session as too long', () => {
    expect(durationCheck(A([entry([{ min: 60, done: true }])]), 70 * MIN, 90).status).toBe('ok')
  })
})
