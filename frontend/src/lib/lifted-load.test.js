// What a set moved, as volume, records and the 1RM read it (lib/lifted-load.js): body weight on a
// pull-up or a dip, the bar under plates logged alone.
import { describe, it, expect } from 'vitest'
import { liftsBody, bodyweightOn, sessionBodyweight, loadedEntry } from './lifted-load.js'
import { workoutVolume, volumeOfWorkout, barFloor } from './history.js'
import { recordsOf, bestVolumeFor } from './records.js'
import { e1rmSeries } from './onerm.js'
import { exerciseHistory } from './exercise-history.js'
import { dropGrid, onBar } from './plates.js'

const PULL_UP = '0652'
const UNEVEN_PULL_UP = '6961'
const CHEST_DIP = '0251'
const WEIGHTED_PULL_UP = '0841'
const ASSISTED_PULL_UP = '0017'      // leverage machine: the weight is the help
const BAND_PULL_UP = '0970'          // help of unknown size
const BENCH_DIP = '0129'             // feet on the floor
const PUSH_UP = '0662'               // a fraction of the body, never measured
const BENCH = '0025'                 // barbell
const LATERAL = '0334'               // dumbbell

const rows = (...pairs) => pairs.map(([w, r]) => ({ w, r, done: true }))
const entry = (id, sets, target = {}) => ({ id, target, sets })
const state = (over = {}) => ({ unit: 'kg', bodyweight: [{ d: '2026-10-31', w: 72 }], workouts: [], ...over })

describe('which exercises lift the whole body', () => {
  it('counts pull-ups, chin-ups, dips, their belt variants and assistance machines', () => {
    for (const id of [PULL_UP, UNEVEN_PULL_UP, CHEST_DIP, WEIGHTED_PULL_UP, ASSISTED_PULL_UP]) expect(liftsBody({ id }), id).toBe(true)
  })
  it('leaves out feet-down variants, unmeasured help and partial body weight', () => {
    for (const id of [BAND_PULL_UP, BENCH_DIP, PUSH_UP, BENCH, LATERAL]) expect(liftsBody({ id }), id).toBe(false)
  })
  it('follows a routine that turned body weight off', () => {
    expect(liftsBody({ id: CHEST_DIP, target: { bodyweight: false } })).toBe(false)
  })
})

describe('the body weight of a session', () => {
  const S = state({ bodyweight: [{ d: '2026-11-10', w: 74 }, { d: '2026-10-01', w: 70 }] })
  it('takes the last weigh-in on or before the day, else the first after it', () => {
    expect(bodyweightOn(S, '2026-11-20')).toBe(74)
    expect(bodyweightOn(S, '2026-10-15')).toBe(70)
    expect(bodyweightOn(S, '2026-09-01')).toBe(70)
    expect(bodyweightOn(state({ bodyweight: [] }), '2026-11-20')).toBe(0)
  })
  it('prefers the weigh-in stamped on the workout', () => {
    expect(sessionBodyweight(S, { d: '2026-11-20', bw: 80 })).toBe(80)
    expect(sessionBodyweight(S, { d: '2026-11-20' })).toBe(74)
  })
})

describe('volume counts the body on a pull-up', () => {
  const S = state()
  it('adds body weight to every rep, belt weight on top', () => {
    const w = { d: '2026-11-23', entries: [entry(UNEVEN_PULL_UP, rows([0, 3], [0, 4]), { bodyweight: true })] }
    expect(workoutVolume(w)).toBe(0)                    // without the profile: what was logged
    expect(workoutVolume(w, S)).toBe(72 * 7)
    const belt = { d: '2026-11-23', entries: [entry(WEIGHTED_PULL_UP, rows([10, 5]))] }
    expect(workoutVolume(belt, S)).toBe(82 * 5)
  })
  it('takes the help off on an assistance machine', () => {
    const w = { d: '2026-11-23', entries: [entry(ASSISTED_PULL_UP, rows([30, 8]))] }
    expect(workoutVolume(w, S)).toBe(42 * 8)
  })
  it('counts drops and both sides at body weight plus their own load', () => {
    const drop = { w: 20, r: 3, done: true, type: 'dropset', drops: [{ w: 0, r: 4 }] }
    const w = { d: '2026-11-23', entries: [entry(WEIGHTED_PULL_UP, [drop])] }
    expect(workoutVolume(w, S)).toBe(92 * 3 + 72 * 4)
  })
  it('keeps the logged number with no weigh-in at all, and for push-ups', () => {
    const w = { d: '2026-11-23', entries: [entry(PULL_UP, rows([5, 5]), { bodyweight: true })] }
    expect(workoutVolume(w, state({ bodyweight: [] }))).toBe(25)
    const push = { d: '2026-11-23', entries: [entry(PUSH_UP, rows([0, 20]), { bodyweight: true })] }
    expect(workoutVolume(push, S)).toBe(0)
  })
  it('leaves warm-ups out as before', () => {
    const w = { d: '2026-11-23', entries: [entry(PULL_UP, [{ w: 0, r: 5, done: true, phase: 'warmup' }, ...rows([0, 5])], { bodyweight: true })] }
    expect(workoutVolume(w, S)).toBe(72 * 5)
  })
})

describe('volume counts the bar when only plates are logged', () => {
  const bench = { d: '2026-11-23', entries: [entry(BENCH, rows([60, 5]))] }
  it('changes nothing for a profile that logs the total', () => {
    expect(workoutVolume(bench, state())).toBe(300)
  })
  it('adds the default bar, or the one set for the exercise', () => {
    expect(workoutVolume(bench, state({ barLog: 'plates' }))).toBe(80 * 5)
    expect(workoutVolume(bench, state({ barLog: 'plates', barWeights: { [BENCH]: 15 } }))).toBe(75 * 5)
    expect(workoutVolume(bench, state({ barLog: 'plates', barWeights: { [BENCH]: 0 } }))).toBe(300)   // "No bar"
  })
  it('leaves exercises without a bar alone', () => {
    const lat = { d: '2026-11-23', entries: [entry(LATERAL, rows([10, 10]))] }
    expect(workoutVolume(lat, state({ barLog: 'plates' }))).toBe(100)
  })
})

describe('every screen reads the recomputed volume, not a stale stored one', () => {
  it('recomputes from the sets and falls back on the stored figure only without them', () => {
    const S = state()
    const w = { d: '2026-11-23', vol: 0, entries: [entry(PULL_UP, rows([0, 10]), { bodyweight: true })] }
    expect(volumeOfWorkout(w, S)).toBe(720)
    expect(volumeOfWorkout({ d: '2026-11-23', vol: 999 }, S)).toBe(999)
  })
})

describe('records', () => {
  const past = { d: '2026-11-20', entries: [entry(PULL_UP, rows([0, 5], [0, 5]), { bodyweight: true })] }
  it('a pull-up volume record is held against past sessions at their body weight', () => {
    const S = state({ workouts: [past] })
    expect(bestVolumeFor(S, PULL_UP)).toBe(720)
    // 11 reps at the same body weight beat 10; the weight record does not move, nothing was added.
    expect(recordsOf(S, entry(PULL_UP, rows([0, 6], [0, 5]), { bodyweight: true }), { d: '2026-11-23' })).toEqual(['rm', 'volume'])
    expect(recordsOf(S, entry(PULL_UP, rows([0, 5], [0, 4]), { bodyweight: true }), { d: '2026-11-23' })).toEqual([])
  })
  it('the 1RM of a pull-up is body plus belt; of a bar logged as plates, plates plus bar', () => {
    const S = state({ workouts: [{ d: '2026-11-20', start: 1, entries: [entry(WEIGHTED_PULL_UP, rows([10, 1]))] }] })
    expect(e1rmSeries(S, WEIGHTED_PULL_UP)[0].y).toBe(82)
    const P = state({ barLog: 'plates', workouts: [{ d: '2026-11-20', start: 1, entries: [entry(BENCH, rows([80, 1]))] }] })
    expect(e1rmSeries(P, BENCH)[0].y).toBe(100)
    expect(e1rmSeries({ ...P, barLog: 'total' }, BENCH)[0].y).toBe(80)
  })
  it('the exercise history shows volume and 1RM as moved, the sets as logged', () => {
    const S = state({ workouts: [{ id: 'a', d: '2026-11-20', start: 1, entries: [entry(WEIGHTED_PULL_UP, rows([10, 1]))] }] })
    const h = exerciseHistory(S, WEIGHTED_PULL_UP)
    expect(h.sessions[0].volume).toBe(82)
    expect(h.sessions[0].e1rm).toBe(82)
    expect(h.sessions[0].sets[0].w).toBe(10)
  })
})

describe('plates logged alone on the bar', () => {
  const P = state({ barLog: 'plates' })
  it('loads the plate line with the bar added', () => {
    expect(onBar(P, BENCH, 60)).toBe(80)
    expect(onBar(state(), BENCH, 60)).toBe(60)
    expect(onBar(P, LATERAL, 10)).toBe(10)
  })
  it('lets warm-ups start from the empty bar, which is 0 plates', () => {
    expect(barFloor(P, BENCH)).toBe(0)
    expect(barFloor(state(), BENCH)).toBe(20)
  })
  it('finds a drop on the bar and gives it back as plates', () => {
    const owns = { ...P, plates: { kg: { 20: 2, 10: 1, 5: 1, 2.5: 1, 1.25: 1 } } }
    const g = dropGrid(owns, { id: BENCH })
    const total = dropGrid({ ...owns, barLog: 'total' }, { id: BENCH })
    expect(g(48)).toBe(total(68) - 20)
  })
  it('does not touch the logged sets themselves', () => {
    const e = entry(BENCH, rows([60, 5]))
    expect(loadedEntry(P, e, 72).sets[0].w).toBe(80)
    expect(e.sets[0].w).toBe(60)
  })
})
