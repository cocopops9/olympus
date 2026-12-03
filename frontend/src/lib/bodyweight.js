// Weigh-ins read back week by week (Discord 'Weight'). From one morning to the next, body weight
// moves with water, salt and the last meal by more than it moves in a month, so the number worth
// following is the week's mean — the one a single weigh-in on the card cannot give you.
import { weekKey } from './format.js'

/**
 * The weigh-ins grouped into weeks, newest week first. Each week carries its mean, how many
 * weigh-ins it holds, the change of its mean from the week before it that has any (null for the
 * first), and its entries newest first. `ws` is the first day of the week (weekStartOf), so the
 * weeks are the ones the calendar and the week strip show. The stored order is not relied on,
 * and an entry with no day or no weight is skipped rather than averaged in as 0.
 * Returns [{ key, avg, n, delta, entries }], `key` being the iso date the week starts on.
 */
export function weeklyWeights(bodyweight, ws) {
  const byWeek = new Map()
  for (const b of Array.isArray(bodyweight) ? bodyweight : []) {
    if (!b?.d || !(Number(b.w) > 0)) continue
    const key = weekKey(b.d, ws)
    if (!byWeek.has(key)) byWeek.set(key, [])
    byWeek.get(key).push(b)
  }
  const weeks = [...byWeek.keys()].sort().map(key => {
    const entries = byWeek.get(key).slice().sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0))
    return { key, n: entries.length, avg: entries.reduce((sum, b) => sum + Number(b.w), 0) / entries.length, entries }
  })
  weeks.forEach((week, i) => { week.delta = i ? week.avg - weeks[i - 1].avg : null })
  return weeks.reverse()
}

// The weigh-in slider's floor and, with no weigh-in yet, its ceiling. 300 covers any body weight
// in kg, but as pounds it would cut off at 136 kg, hence the separate ceiling for lb.
export const SCALE_FLOOR = 1
const FULL_CEILING = { kg: 300, lb: 660 }
// Once there is a weigh-in, the slider spans 40 kg around it: a week-to-week change is a kilo or
// two, so a 0-300 track spends almost all of its width on values nobody will pick and leaves
// about a kilo per few pixels for the ones they will. 40 kg is 88.2 lb; the lb span is the whole
// pound below it, so both edges stay round numbers.
const WINDOW_SPAN = { kg: 40, lb: 88 }

/**
 * The range the body-weight slider covers, fixed for the time the sheet is open.
 * `previous` is the last logged weight (in `unit`), or null/0 before the first weigh-in.
 * Before the first weigh-in it is the full range in 0.5 steps. After it, a window of
 * WINDOW_SPAN centred on the previous weight, edges rounded to whole units, in 0.1 steps
 * (the window is narrow enough for that to land under a finger). When the centre sits so low
 * that the window would cross the floor, the window is moved up rather than cut, so its width
 * never changes. A typed value may lie outside the window; the slider only pins at its edge.
 * Returns { lo, hi, step }.
 */
export function weighInScale(previous, unit) {
  const u = unit === 'lb' ? 'lb' : 'kg'
  const prev = Number(previous)
  if (!(prev > 0)) return { lo: SCALE_FLOOR, hi: FULL_CEILING[u], step: 0.5 }
  const span = WINDOW_SPAN[u]
  const lo = Math.max(SCALE_FLOOR, Math.round(prev - span / 2))
  return { lo, hi: lo + span, step: 0.1 }
}
