// Telos: the numbers behind Today's widgets (views/Home.jsx, docs/dev/TELOS.md). Pure, so what a
// widget claims can be tested instead of eyeballed.
import { fatigueStateOf } from './recovery-view.js'
import { FATIGUE_STATES } from './recovery.js'

// The muscles the Recovery widget weighs: the big movers a session is planned around. The small
// and stabilising ones (neck, serratus, forearms, shins…) would only dilute the share with
// muscles nobody schedules a day for.
export const MAJOR_MUSCLES = ['chest', 'upper-back', 'deltoids', 'biceps', 'triceps', 'abs', 'gluteal', 'quadriceps', 'hamstring', 'calves']

/**
 * Recovery at a glance, from fatigueOf()'s per-muscle values: the share of the major muscles that
 * are ready (0–100), the most fatigued of them when one is fatigued, and whether anything was
 * trained at all — with no training there is nothing to recover from, and the widget says so
 * rather than show a full ring that means nothing.
 * @returns {{ pct: number, sorest: string|null, trained: boolean }}
 */
export function readinessOf(fatigue) {
  const vals = MAJOR_MUSCLES.map(slug => [slug, Math.max(0, Number(fatigue?.[slug]) || 0)])
  const ready = vals.filter(([, v]) => fatigueStateOf(v) === FATIGUE_STATES.READY).length
  let sorest = null, worst = 0
  for (const [slug, v] of vals) if (v > worst) { worst = v; sorest = slug }
  return {
    pct: Math.round(100 * ready / MAJOR_MUSCLES.length),
    sorest: fatigueStateOf(worst) === FATIGUE_STATES.FATIGUED ? sorest : null,
    trained: worst > 0,
  }
}

const dayMs = 86400000
const isoMs = iso => Date.parse(iso + 'T12:00:00Z')

/**
 * How the body weight moved over the last `days` days: the latest weigh-in against the last one
 * at least that long before it (or, when there is none that old, the first one). null with fewer
 * than two weigh-ins or no movement worth a sign. Entries are { d: 'YYYY-MM-DD', w } in order.
 */
export function weightDelta(bodyweight, days = 7) {
  const list = (bodyweight || []).filter(b => b && Number.isFinite(Number(b.w)) && typeof b.d === 'string')
  if (list.length < 2) return null
  const last = list[list.length - 1]
  const cut = isoMs(last.d) - days * dayMs
  let base = list[0]
  for (const b of list) if (isoMs(b.d) <= cut) base = b
  if (base === last) return null
  const delta = Math.round((Number(last.w) - Number(base.w)) * 10) / 10
  return delta === 0 ? null : delta
}

/**
 * The points of a sparkline for `values`, as an SVG polyline `points` string inside a box of
 * `w`×`h`, `pad` from its edges; the heaviest value at the top. One value draws a flat line, and
 * no values draw nothing.
 */
export function sparkPoints(values, w = 120, h = 28, pad = 2) {
  const v = (values || []).map(Number).filter(Number.isFinite)
  if (!v.length) return ''
  const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1
  const step = v.length > 1 ? (w - 2 * pad) / (v.length - 1) : 0
  const y = x => hi === lo ? h / 2 : pad + (1 - (x - lo) / span) * (h - 2 * pad)
  const pts = v.length > 1 ? v : [v[0], v[0]]
  const dx = v.length > 1 ? step : w - 2 * pad
  return pts.map((x, i) => `${round(pad + i * dx)},${round(y(x))}`).join(' ')
}
const round = n => Math.round(n * 10) / 10
