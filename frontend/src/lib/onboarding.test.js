// What the onboarding gives a newcomer for their answers (lib/onboarding.js).
import { describe, expect, it } from 'vitest'
import { DEFAULT_ANSWERS, EQUIPMENT_AT, applyOnboarding, cleanDays, needsOnboarding, planFor, planIdFor, scheduleOnDays } from './onboarding.js'
import { EXIDX } from './exercises.js'
import { eqAvailable } from './equipment.js'

describe('needsOnboarding', () => {
  it('is for a profile with nothing planned, nothing logged and never welcomed', () => {
    expect(needsOnboarding({ routines: [], workouts: [] })).toBe(true)
    expect(needsOnboarding({ routines: [{ id: 'r' }], workouts: [] })).toBe(false)
    expect(needsOnboarding({ routines: [], workouts: [{ id: 'w' }] })).toBe(false)
    expect(needsOnboarding({ routines: [], workouts: [], hints: { welcomed: true } })).toBe(false)
    expect(needsOnboarding({ routines: [], workouts: [], onboarding: { at: 1 } })).toBe(false)
    expect(needsOnboarding(null)).toBe(false)
  })
})

describe('the plan for the answers', () => {
  it('cleans the days: whole weekdays, once each, Monday first, Sunday last', () => {
    expect(cleanDays([0, 5, 1, 1, 9, 'x', 3])).toEqual([1, 3, 5, 0])
  })
  it('four days or more: Upper / Lower, wherever they train', () => {
    expect(planIdFor({ goal: 'strength', days: [1, 2, 4, 5], place: 'gym' })).toBe('upper-lower')
    expect(planIdFor({ goal: 'fat', days: [1, 2, 3, 4, 5], place: 'body' })).toBe('upper-lower')
  })
  it('outside a gym, or on one or two days: full body', () => {
    expect(planIdFor({ goal: 'strength', days: [1, 3, 5], place: 'home' })).toBe('full-body')
    expect(planIdFor({ goal: 'muscle', level: 'seasoned', days: [2, 4], place: 'gym' })).toBe('full-body')
  })
  it('three gym days: 5×5 for strength, Push / Pull / Legs for muscle past the start, full body otherwise', () => {
    expect(planIdFor({ goal: 'strength', level: 'new', days: [1, 3, 5], place: 'gym' })).toBe('5x5')
    expect(planIdFor({ goal: 'muscle', level: 'some', days: [1, 3, 5], place: 'gym' })).toBe('ppl')
    expect(planIdFor({ goal: 'muscle', level: 'new', days: [1, 3, 5], place: 'gym' })).toBe('full-body')
    expect(planIdFor({ goal: 'fit', level: 'seasoned', days: [1, 3, 5], place: 'gym' })).toBe('full-body')
  })
  it('puts the routines on the days in order, starting again when they run out', () => {
    expect(scheduleOnDays(['a', 'b'], [5, 1, 3])).toEqual({ 1: ['a'], 3: ['b'], 5: ['a'] })
    expect(scheduleOnDays([], [1])).toEqual({})
  })
  it('a three-routine plan on two days uses its first two, each on a day', () => {
    const p = planFor({ days: [2, 6], place: 'gym' })
    expect(p.planId).toBe('full-body')
    expect(p.routines.map(r => r.name)).toEqual(['Full Body A', 'Full Body B'])
    expect(p.week).toEqual({ 2: [p.routines[0].id], 6: [p.routines[1].id] })
  })
  it('no day picked falls back on Monday, Wednesday and Friday', () => {
    expect(planFor({ days: [] }).days).toEqual(DEFAULT_ANSWERS.days)
  })
  it('fits a home plan to what a home has: no exercise asks for a barbell or a machine', () => {
    for (const place of ['home', 'body']) {
      const p = planFor({ place, days: [1, 3, 5] })
      for (const r of p.routines) for (const e of r.ex) expect(eqAvailable(EQUIPMENT_AT[place], EXIDX[e.id]), place + ' ' + e.id).toBe(true)
    }
  })
})

describe('applyOnboarding', () => {
  it('writes the plan, the week, the reminder and the answers, and counts as welcomed', () => {
    const s = { routines: [], workouts: [], week: {}, hints: { tips: { x: true } } }
    const plan = applyOnboarding(s, { goal: 'strength', level: 'some', days: [1, 3, 5], place: 'gym', remind: 'morning' }, { tz: 'Europe/Lisbon', now: 5 })
    expect(plan.planId).toBe('5x5')
    expect(s.routines).toHaveLength(3)
    expect(s.week).toEqual({ 1: [s.routines[0].id], 3: [s.routines[1].id], 5: [s.routines[2].id] })
    expect(s.reminder).toEqual({ on: true, time: '07:30', tz: 'Europe/Lisbon' })
    expect(s.onboarding).toEqual({ goal: 'strength', level: 'some', place: 'gym', planId: '5x5', at: 5 })
    expect(s.hints).toEqual({ tips: { x: true }, welcomed: true })
    expect(needsOnboarding(s)).toBe(false)
    expect(s.equipProfiles).toBeUndefined()   // a gym is everything: no profile, no filter
  })
  it('outside a gym, adds an equipment profile with its translated name and switches it on', () => {
    const s = { routines: [], workouts: [] }
    applyOnboarding(s, { place: 'home', remind: 'off' }, { names: { home: 'Zuhause' } })
    expect(s.equipProfiles).toHaveLength(1)
    expect(s.equipProfiles[0]).toMatchObject({ name: 'Zuhause', equipment: EQUIPMENT_AT.home })
    expect(s.activeEquipId).toBe(s.equipProfiles[0].id)
    expect(s.equipFilterOn).toBe(true)
    expect(s.reminder).toBeUndefined()   // no reminder asked for: none switched on
  })
})
