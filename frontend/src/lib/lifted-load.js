// The load a set actually moved, as opposed to the number typed into its weight field.
//
// Two kinds of exercise log something other than the load:
//
//   On the lifter: pull-ups, chin-ups, muscle-ups and dips lift the whole body. Their weight
//   field holds what was *added* (a belt, a vest; history.js isBw: "`w` means added weight"), or
//   on an assistance machine the help the stack gave (exercises.js isAssisted). What moved is
//   body + added, or body - help. Other body-weight exercises (push-ups, crunches, lunges) move a
//   fraction of the body that depends on the movement and the person, so they keep counting
//   what was logged: an invented fraction would be a number nobody measured.
//
//   Barbells logged as plates: a profile can say it logs only the plates on a bar
//   (S.barLog === 'plates', Settings). The bar it is set up with (bar.js barWeightFor: the
//   exercise's own, else the bar type's default) is then part of every set. Each finished
//   entry keeps the bar it was lifted on (entry.bar, stampBar), so a session on a 10 kg bar and
//   one on a 30 kg bar are told apart and a later change of the setting leaves the past alone.
//
// Volume and the one-rep max are about what moved, so they read sets through here. The weight
// record reads the bar too (withBar), but not the body: a heavier body is not a stronger pull-up.
// Progression and the prefilled weight keep the logged number, which is what goes on the bar.
//
// The body weight of a session is the weigh-in stamped on it when there is one, else the last
// weigh-in on or before its day, else the first one after it (body mass moves by a few percent
// over months, so the nearest weigh-in is the best estimate there is). With no weigh-in at all
// the logged number stands, as it did before.
import { EXIDX, isAssisted, isBodyweightEq } from './exercises.js'
import { barWeightFor, usesBar } from './bar.js'
import { isSideSet } from './workout-model.js'

/** Whether this profile logs barbell sets as the plates only (the bar is added on top). */
export const barLoggedAsPlates = S => S?.barLog === 'plates'

// Movements that lift the whole body off the floor. Italian names too, for exercises people add
// themselves ("trazioni", "dip alle parallele").
const LIFTER_MOVEMENT = /\b(pull[- ]?ups?|chin[- ]?ups?|muscle[- ]?ups?|dips?|trazion[ei]|parallele)\b/i
// Variants that keep the feet on a bench, a chair, the floor or a box carry part of the body,
// by an amount nobody measures; so do stretches and the movements that merely share the bar.
// "weighted tricep dips" (1755) is done off a bench by its own instructions, though its name
// does not say so.
const FEET_DOWN = /\b(bench|floor|chairs?|seated|box|kneeling|knee|stretch|plank|leg curl)\b/i
const BENCH_DIP_IDS = new Set(['1755'])
// Help that is not a weight stack (a band, a partner, a box) is help of unknown size.
const UNMEASURED_HELP = /\bassist(ed)?\b/i
const BAND_EQ = new Set(['band', 'resistance band'])

const nameOf = entry => EXIDX[entry?.id]?.n || entry?.name || entry?.n || ''

/** Whether an entry's sets lift the whole body (a pull-up, a dip, or their assisted machine). */
export function liftsBody(entry) {
  if (!entry?.id) return false
  const ex = EXIDX[entry.id]
  const name = nameOf(entry)
  if (!LIFTER_MOVEMENT.test(name)) return false
  // An assistance machine's knee pad is where the stack pushes: the help is the weight logged.
  if (isAssisted(entry)) return true
  if (FEET_DOWN.test(name) || BENCH_DIP_IDS.has(entry.id)) return false
  if (UNMEASURED_HELP.test(name) || BAND_EQ.has(ex?.eq)) return false
  // A routine can turn body weight off for a lift logged as the total (a dip machine set up as
  // an ordinary stack); a belt or vest variant ('weighted' equipment) logs the plate on the belt.
  const flag = entry.target?.bodyweight ?? entry.bodyweight
  if (flag != null) return !!flag
  return isBodyweightEq(ex || entry) || ex?.eq === 'weighted'
}

const ISO = /^\d{4}-\d{2}-\d{2}$/
const pad = n => String(n).padStart(2, '0')
function dayOf(w) {
  if (ISO.test(String(w?.d || ''))) return w.d
  const t = Number(w?.start)
  if (Number.isFinite(t) && t > 0) {
    const d = new Date(t)
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  }
  return null
}

/** The body weight on `day` (YYYY-MM-DD): the last weigh-in on or before it, else the first after. 0 with none. */
export function bodyweightOn(S, day) {
  const list = (Array.isArray(S?.bodyweight) ? S.bodyweight : [])
    .filter(b => ISO.test(String(b?.d || '')) && Number(b.w) > 0)
    .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0))
  if (!list.length) return 0
  if (!day) return Number(list[list.length - 1].w)
  let found = null
  for (const b of list) { if (b.d <= day) found = b; else break }
  return Number((found || list[0]).w)
}

/** The body weight a workout was done at: its own weigh-in, else the nearest one (see above). */
export function sessionBodyweight(S, w) {
  const own = Number(w?.bw)
  return own > 0 ? own : bodyweightOn(S, dayOf(w))
}

/**
 * The function that turns a logged weight of `entry` into the load moved, for a session at body
 * weight `bw`. The identity for every exercise this file does not concern.
 */
export function loadFnFor(S, entry, bw) {
  if (liftsBody(entry)) {
    if (!(bw > 0)) return w => w
    if (isAssisted(entry)) return w => Math.max(0, bw - w)
    return w => bw + w
  }
  const bar = barUnder(S, entry)
  if (bar > 0) return w => w + bar
  return null
}

/**
 * The bar to add to every logged weight of `entry`: 0 unless its weights are plates only.
 *
 * A finished entry carries the bar it was lifted on (`entry.bar`, stamped at the finish by
 * stampBar): 20 kg of plates on a 10 kg bar and on a 30 kg bar are different lifts, and a bar
 * changed in the settings next month must not rewrite what this session moved. An entry without
 * the stamp (a session still running, or one saved before stamps existed) is read with the
 * profile's settings as they are now.
 */
export function barUnder(S, entry) {
  if (!usesBar(entry?.id)) return 0
  const own = entry.bar
  if (typeof own === 'number' && Number.isFinite(own) && own >= 0) return own
  return barLoggedAsPlates(S) ? (barWeightFor(S, entry.id) || 0) : 0
}

/**
 * `entry` with the bar it was stamped with at the finish: the profile's bar for it when this
 * profile logs plates only, else the entry unchanged (its weights already are the total).
 */
export function stampBar(S, entry) {
  if (!entry || !usesBar(entry.id) || !barLoggedAsPlates(S)) return entry
  if (typeof entry.bar === 'number' && Number.isFinite(entry.bar) && entry.bar >= 0) return entry
  return { ...entry, bar: barWeightFor(S, entry.id) || 0 }
}

/**
 * `entry` with the bar added to every weight, and nothing else: what the weight record compares.
 * Body weight stays out of it (a heavier body is not a heavier pull-up), the bar does not: the
 * bar is lifted on every rep, and 20 kg of plates on a 30 kg bar is a heavier set than on a 10 kg
 * one. A set logged at 0 is the empty bar.
 */
export function withBar(S, entry) {
  const bar = barUnder(S, entry)
  if (!(bar > 0) || !Array.isArray(entry?.sets)) return entry
  const f = w => w + bar
  return {
    ...entry,
    sets: entry.sets.map(s => (isSideSet(s)
      ? { ...mapRow(s, f), sides: { L: mapRow(s.sides.L, f), R: mapRow(s.sides.R, f) } }
      : mapRow(s, f))),
  }
}

const num = v => Number(v) || 0
const mapRow = (row, f) => {
  if (!row || typeof row !== 'object') return row
  const out = { ...row, w: f(num(row.w)) }
  if (Array.isArray(row.drops)) out.drops = row.drops.map(d => (d && typeof d === 'object' ? { ...d, w: f(num(d.w)) } : d))
  return out
}

/** `entry` with every weight (sides and drops included) replaced by the load it moved. */
export function loadedEntry(S, entry, bw) {
  const f = loadFnFor(S, entry, bw)
  if (!f || !Array.isArray(entry?.sets)) return entry
  return {
    ...entry,
    sets: entry.sets.map(s => (isSideSet(s)
      ? { ...mapRow(s, f), sides: { L: mapRow(s.sides.L, f), R: mapRow(s.sides.R, f) } }
      : mapRow(s, f))),
  }
}

/** Workout `w` with its entries read as load moved (loadedEntry), at its own body weight. */
export function loadedWorkout(S, w) {
  if (!S || !Array.isArray(w?.entries)) return w
  const bw = sessionBodyweight(S, w)
  let changed = false
  const entries = w.entries.map(e => {
    const out = loadedEntry(S, e, bw)
    if (out !== e) changed = true
    return out
  })
  return changed ? { ...w, entries } : w
}

/**
 * Writes on every saved entry that has no bar stamp yet the bar it is read with now (barUnder):
 * the bar setting under plates logged alone, 0 when the profile logs the total. Called just
 * before a bar setting or the plates-only switch changes, so the change reaches the sessions to
 * come and leaves what the past ones moved as it was. `exId` limits it to one exercise.
 * Mutates `S.workouts` in place (a store update draft).
 */
export function freezeBars(S, exId = null) {
  for (const w of Array.isArray(S?.workouts) ? S.workouts : []) {
    if (!Array.isArray(w?.entries)) continue
    w.entries.forEach((e, i) => {
      if (!e || (exId != null && e.id !== exId) || !usesBar(e.id)) return
      if (typeof e.bar === 'number' && Number.isFinite(e.bar) && e.bar >= 0) return
      w.entries[i] = { ...e, bar: barUnder(S, e) }
    })
  }
}
