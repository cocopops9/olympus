// Telos: the onboarding's decisions (views/Onboarding.jsx, docs/dev/TELOS.md). Pure: the answers
// in, the plan and the profile changes out, so what a newcomer is given can be tested.
//
// Five answers: a goal, how long they have lifted, the weekdays they can train, where they train,
// and when to be reminded. Every one has a default, so "Continue" through the whole flow still
// ends on a sensible plan.
import { buildStarterPlan } from './starter.js'
import { newProfile } from './equipment.js'

export const GOALS = ['muscle', 'strength', 'fit', 'fat']
export const LEVELS = ['new', 'some', 'seasoned']
export const PLACES = ['gym', 'home', 'body']
// Reminder times, local; null is no reminder.
export const REMIND_AT = { morning: '07:30', midday: '12:00', evening: '18:00', off: null }

export const DEFAULT_ANSWERS = Object.freeze({ goal: 'muscle', level: 'new', days: [1, 3, 5], place: 'gym', remind: 'evening' })

// What the two places other than a gym hold. A gym is everything: the plan as written.
export const EQUIPMENT_AT = {
  home: ['body weight', 'dumbbell', 'bench', 'band', 'resistance band', 'pull-up bar'],
  body: ['body weight', 'pull-up bar'],
}

/** Whether a profile should be onboarded: nothing planned, nothing logged, never welcomed. */
export function needsOnboarding(S) {
  return !!S && !S.onboarding && !(S.routines?.length) && !(S.workouts?.length) && !S.hints?.welcomed
}

/** The weekdays picked, cleaned: whole days 0–6 (DAYN, 0 = Sunday), each once, Monday first. */
export function cleanDays(days) {
  const set = [...new Set((days || []).map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))]
  const order = d => (d + 6) % 7   // Monday 0 … Sunday 6
  return set.sort((a, b) => order(a) - order(b))
}

/**
 * The starter plan for the answers (lib/starter.js). Four days or more get Upper / Lower; outside
 * a gym, full body, since 5×5 and Push / Pull / Legs lean on barbells and machines; one or two
 * days, full body; otherwise a strength goal gets 5×5, muscle with some experience Push / Pull /
 * Legs, and everyone else full body — the plan a beginner gets most out of.
 */
export function planIdFor({ goal, level, days, place } = {}) {
  const n = cleanDays(days).length
  if (n >= 4) return 'upper-lower'
  if (place && place !== 'gym') return 'full-body'
  if (n <= 2) return 'full-body'
  if (goal === 'strength') return '5x5'
  if (goal === 'muscle' && level && level !== 'new') return 'ppl'
  return 'full-body'
}

/** { [weekday]: [routineId] }: the routines in order on the days picked, starting again when they run out. */
export function scheduleOnDays(routineIds, days) {
  const ids = routineIds || [], out = {}
  if (!ids.length) return out
  cleanDays(days).forEach((d, i) => { out[d] = [ids[i % ids.length]] })
  return out
}

/**
 * The plan for the answers: its id, fresh routines fitted to the place, and the week to put them
 * on. Days not picked are left out; a plan of three routines on two days uses its first two.
 */
export function planFor(answers) {
  const a = { ...DEFAULT_ANSWERS, ...answers }
  const days = cleanDays(a.days).length ? cleanDays(a.days) : DEFAULT_ANSWERS.days
  const planId = planIdFor({ ...a, days })
  const built = buildStarterPlan(planId, EQUIPMENT_AT[a.place] || undefined)
  const used = built.routines.slice(0, Math.min(built.routines.length, days.length))
  return { planId, routines: used, week: scheduleOnDays(used.map(r => r.id), days), days }
}

/**
 * Writes the onboarding into the training document `s`, in place: the plan's routines and week,
 * an equipment profile for home or body weight (switched on, so the library shows what they can
 * do), the reminder, and the answers themselves for the coach. `names` gives the equipment
 * profile its translated name. Returns the plan.
 */
export function applyOnboarding(s, answers, { names = {}, tz = null, now = Date.now() } = {}) {
  const a = { ...DEFAULT_ANSWERS, ...answers }
  const plan = planFor(a)
  s.routines = [...(s.routines || []), ...plan.routines]
  s.week = { ...(s.week || {}), ...plan.week }
  if (EQUIPMENT_AT[a.place]) {
    const p = { ...newProfile(names[a.place] || a.place), equipment: [...EQUIPMENT_AT[a.place]] }
    s.equipProfiles = [...(s.equipProfiles || []), p]
    s.activeEquipId = p.id
    s.equipFilterOn = true
  }
  const time = REMIND_AT[a.remind]
  if (time) s.reminder = { ...(s.reminder || {}), on: true, time, tz }
  s.onboarding = { goal: a.goal, level: a.level, place: a.place, planId: plan.planId, at: now }
  s.hints = { ...(s.hints || {}), welcomed: true }
  return plan
}
