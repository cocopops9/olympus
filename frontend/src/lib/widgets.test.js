// The Telos home-screen widgets' words (lib/widgets.js): what each one claims, for which day.
import { describe, expect, it } from 'vitest'
import { buildWidgetSnapshot, todayOf, weekOf, streakAt, streakOf, recoveryOf, weightOf, restOf, widgetLookOf, WIDGET_DAYS } from './widgets.js'

const ex = n => Array.from({ length: n }, (_, i) => ({ id: '00' + (25 + i), sets: 3, reps: 5 }))
// Thursday 4 December 2025 is the "today" of these tests; the week starts on Monday the 1st.
const TODAY = '2025-12-04'
const at = (iso, h = 9) => new Date(iso + 'T' + String(h).padStart(2, '0') + ':00:00').getTime()
const workout = (id, d, routineId, mins = 60) => ({
  id, d, name: routineId === 'legs' ? 'Leg Day' : routineId === 'push' ? 'Push Day' : 'Free', routineId, routineIds: [routineId],
  start: at(d, 10), end: at(d, 10) + mins * 60000,
  entries: [{ id: '0025', sets: [{ w: 100, r: 5, done: true }, { w: 100, r: 5, done: true }] }],
})
const base = (over = {}) => ({
  weekStart: 1, unit: 'kg', dayPlan: {}, bodyweight: [], workouts: [],
  routines: [{ id: 'legs', name: 'Leg Day', ex: ex(6) }, { id: 'push', name: 'Push Day', ex: ex(5) }],
  // Monday legs, Thursday legs, Friday push.
  week: { 1: ['legs'], 4: ['legs'], 5: ['push'] },
  ...over,
})

describe('Today widget', () => {
  it('offers the planned session with one tap to start it', () => {
    const w = todayOf(base(), TODAY)
    expect(w).toMatchObject({ kind: 'train', title: 'Leg Day', sub: '6 exercises', glyph: 'dumbbell', action: 'start' })
    expect(w.eyebrow).toMatch(/THURSDAY/)
    expect(w.eyebrow).toBe(w.eyebrow.toUpperCase())
  })

  it('names the next session on a rest day', () => {
    const w = todayOf(base(), '2025-12-02')
    expect(w).toMatchObject({ kind: 'rest', title: 'Rest day', glyph: 'moon', action: 'plan' })
    expect(w.sub).toBe('Next: Leg Day · Thursday')
  })

  it('reports the session once it is logged, with its length and the week', () => {
    const S = base({ workouts: [workout('a', '2025-12-01', 'legs'), workout('b', TODAY, 'legs', 64)] })
    const w = todayOf(S, TODAY)
    expect(w).toMatchObject({ kind: 'done', title: 'Leg Day, done', glyph: 'check', action: 'history' })
    expect(w.sub).toContain('1h 4m')
    expect(w.sub).toContain('2 of 3 this week')
  })

  it('keeps asking for the plan when only a different session was logged today', () => {
    const S = base({ workouts: [workout('x', TODAY, 'push')] })
    expect(todayOf(S, TODAY).kind).toBe('train')
  })

  it('says to set up a plan when there is none', () => {
    expect(todayOf(base({ routines: [], week: {} }), TODAY).sub).toBe('Set up your plan in Telos')
  })
})

describe('This week widget', () => {
  it('marks done days, today and the planned days still to come, and never a missed one', () => {
    const S = base({ workouts: [workout('a', '2025-12-01', 'legs')] })
    const w = weekOf(S, TODAY)
    expect(w.dots.map(d => d.s)).toEqual(['done', 'off', 'off', 'today', 'plan', 'off', 'off'])
    expect(w.dots.map(d => d.l)).toEqual(['M', 'T', 'W', 'T', 'F', 'S', 'S'])
    expect(w.label).toBe('1 of 3')
  })

  it('shows today as done once trained', () => {
    const S = base({ workouts: [workout('a', TODAY, 'legs')] })
    expect(weekOf(S, TODAY).dots[3].s).toBe('today-done')
  })

  it('follows a Sunday week start', () => {
    expect(weekOf(base({ weekStart: 0 }), TODAY).dots[0].l).toBe('S')
  })
})

describe('Streak widget', () => {
  const three = [workout('a', '2025-11-17', 'legs'), workout('b', '2025-11-24', 'legs'), workout('c', '2025-12-01', 'legs')]

  it('counts weeks in a row, the week under way included', () => {
    expect(streakAt(base({ workouts: three }), TODAY)).toBe(3)
  })

  it('does not break while the current week still has time', () => {
    expect(streakAt(base({ workouts: three.slice(0, 2) }), TODAY)).toBe(2)
  })

  it('breaks after a whole week without training', () => {
    expect(streakAt(base({ workouts: [workout('a', '2025-11-17', 'legs')] }), TODAY)).toBe(0)
  })

  it('ignores workouts after the day it is asked for', () => {
    expect(streakAt(base({ workouts: [workout('z', '2025-12-10', 'legs')] }), TODAY)).toBe(0)
  })

  it('shows how many more keep it going', () => {
    const w = streakOf(base({ workouts: three }), TODAY)
    expect(w).toMatchObject({ big: '3', unit: 'weeks', line: '2 more keep it going' })
    expect(w.frac).toBeCloseTo(1 / 3)
  })

  it('turns a broken streak into a fresh start, without blame', () => {
    const w = streakOf(base({ workouts: [workout('a', '2025-11-03', 'legs')] }), TODAY)
    expect(w).toMatchObject({ big: '0', unit: 'of 3', frac: 0 })
    expect(w.line).toBe('A fresh start. 3 to go.')
    expect(w.eyebrow).toBe('NEW WEEK')
  })

  it('says the week is done once the plan is met', () => {
    const S = base({ workouts: [workout('a', '2025-12-01', 'legs'), workout('b', '2025-12-02', 'push'), workout('c', TODAY, 'legs')] })
    expect(streakOf(S, TODAY)).toMatchObject({ frac: 1, line: 'This week is done' })
  })
})

describe('Recovery widget', () => {
  it('reads fully rested with nothing trained', () => {
    expect(recoveryOf(base(), TODAY)).toMatchObject({ pct: 100, fresh: 'Fully rested', resting: '' })
  })

  it('lists the muscles still resting after a heavy session, and recovers over the days after', () => {
    const heavy = { id: 'h', d: TODAY, name: 'Legs', start: at(TODAY, 7), end: at(TODAY, 8),
      entries: [{ id: '0043', sets: Array.from({ length: 8 }, () => ({ w: 140, r: 8, done: true })) }] }
    const S = base({ workouts: [heavy], bodyweight: [{ d: TODAY, w: 80 }] })
    const now = recoveryOf(S, TODAY, { now: at(TODAY, 9) })
    expect(now.pct).toBeLessThan(100)
    expect(now.resting).toMatch(/^Resting: /)
    const later = recoveryOf(S, '2025-12-09')
    expect(later.pct).toBeGreaterThanOrEqual(now.pct)
  })
})

describe('Body weight widget', () => {
  it('asks for a first weigh-in', () => {
    expect(weightOf(base())).toMatchObject({ big: '', line: 'Log your first weigh-in', points: [] })
  })

  it('shows the last weight, the week’s change and the trend between 0 and 1', () => {
    const bodyweight = [{ d: '2025-11-25', w: 79.1 }, { d: '2025-11-28', w: 78.9 }, { d: '2025-12-02', w: 78.6 }, { d: TODAY, w: 78.4 }]
    const w = weightOf(base({ bodyweight }))
    expect(w.big).toBe('78.4')
    expect(w.delta).toBe('−0.7 kg · 7 days')
    expect(w.points[0]).toBe(1)
    expect(w.points.at(-1)).toBe(0)
  })
})

describe('Rest timer widget', () => {
  const active = { name: 'Push Day', cur: 0, entries: [
    { id: '0025', sets: [{ w: 90, r: 5, done: true }, { w: 90, r: 5, done: true }, { w: 90, r: 5, done: false }, { w: 90, r: 5, done: false }, { w: 90, r: 5, done: false }] },
    { id: '0026', sets: [{ w: 30, r: 10, done: false }] },
  ] }

  it('is empty with no session', () => {
    expect(restOf(base(), null)).toBeNull()
  })

  it('names the next set while resting', () => {
    const r = restOf(base({ active }), { forIdx: 0, left: 80 })
    expect(r.eyebrow).toBe('REST · SET 3 OF 5')
    expect(r.next).toBe('Next: 90 kg × 5')
    expect(r.title).toBeTruthy()
  })

  it('moves on to the next exercise after the last set of one', () => {
    const done = { ...active, entries: [{ ...active.entries[0], sets: active.entries[0].sets.map(s => ({ ...s, done: true })) }, active.entries[1]] }
    const r = restOf(base({ active: done }), { forIdx: 0 })
    expect(r.eyebrow).toBe('REST · SET 1 OF 1')
    expect(r.next).toBe('Next: 30 kg × 10')
  })

  it('leaves an edit of a saved workout alone', () => {
    expect(restOf(base({ active: { ...active, editingWorkoutId: 'w1' } }), null)).toBeNull()
  })
})

describe('snapshot', () => {
  it('covers today and the next days, each with its own words', () => {
    const snap = buildWidgetSnapshot(base(), { now: at(TODAY) })
    const keys = Object.keys(snap.days)
    expect(keys).toHaveLength(WIDGET_DAYS)
    expect(keys[0]).toBe(TODAY)
    expect(snap.days[TODAY].today.kind).toBe('train')
    expect(snap.days['2025-12-06'].today.kind).toBe('rest')
    expect(snap.look).toBe('glass')
    expect(snap.v).toBe(1)
    // Plain data: it crosses the bridge as JSON.
    expect(JSON.parse(JSON.stringify(snap))).toEqual(snap)
  })

  it('carries the look from Settings, and only a known one', () => {
    expect(widgetLookOf({ widgetLook: 'clear' })).toBe('clear')
    expect(widgetLookOf({ widgetLook: 'neon' })).toBe('glass')
  })
})
