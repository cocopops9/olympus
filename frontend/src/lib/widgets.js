// Telos home-screen widgets (Android): what each widget says, worked out here and handed to the
// native side as one small snapshot (docs/dev/TELOS.md, "Home-screen widgets"). The widgets never
// read the app's state themselves: Android draws them in the launcher, long after the WebView that
// knows the plan has been frozen. So this file says everything in advance, in the app's language,
// for today and the seven days after it. The phone picks the entry for its own date, which keeps
// "Today" right past midnight without the app being opened.
//
// Pure apart from the clock it is given, so what a widget claims is tested (widgets.test.js).
import { t, tn, dateLocale } from './i18n-core.js'
import { fmtNum, isoOf, weekKey, weekStartOf, weekDayOffset, durPart, exerciseNameText } from './format.js'
import { effectiveRoutines } from './history.js'
import { weekTally } from './queue.js'
import { fatigueOf, LB_TO_KG } from './recovery.js'
import { readinessOf, weightDelta, MAJOR_MUSCLES } from './today-widgets.js'
import { fatigueStateOf } from './recovery-view.js'
import { FATIGUE_STATES } from './recovery.js'
import { MUSCLE_NAME } from './muscles.js'
import { EXIDX } from './exercises.js'

export const WIDGET_KINDS = ['today', 'week', 'streak', 'recovery', 'weight', 'rest']
export const WIDGET_LOOKS = ['glass', 'clear', 'solid']
// Today plus the next seven: a phone left alone for a week still shows the right day.
export const WIDGET_DAYS = 8

const DAY = 86400000
const noon = iso => new Date(iso + 'T12:00:00')
const addDays = (iso, n) => { const d = noon(iso); d.setDate(d.getDate() + n); return isoOf(d) }
const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : s)
const upper = s => (s || '').toLocaleUpperCase(dateLocale())
const fmtDay = (iso, opts) => { try { return noon(iso).toLocaleDateString(dateLocale(), opts) } catch { return iso } }
const routineIdsOf = w => (Array.isArray(w.routineIds) ? w.routineIds : w.routineId != null ? [w.routineId] : [])

/** The look the user picked in Settings → Widgets; glass when there is none. */
export const widgetLookOf = S => (WIDGET_LOOKS.includes(S?.widgetLook) ? S.widgetLook : 'glass')

/**
 * Today's widget for one date: a session to start, a rest day with what comes next, or the
 * session already done. `glyph` names the native icon; `open` is where a tap on the widget goes
 * and `action` where its button goes (lib/widget-links.js).
 */
export function todayOf(S, iso) {
  const eyebrow = upper(fmtDay(iso, { weekday: 'long', day: 'numeric', month: 'short' }))
  const routines = effectiveRoutines(S, iso)
  const logged = S.workouts.filter(w => w.d === iso)
  const covered = routines.length
    ? routines.every(r => logged.some(w => routineIdsOf(w).includes(r.id)))
    : logged.length > 0
  const thisWeek = weekTally(S, iso)
  if (logged.length && covered) {
    const last = logged.at(-1)
    const bits = last.start && last.end ? durPart(last.end - last.start) : []
    if (thisWeek.planned) bits.push(t('{0} of {1} this week', thisWeek.done, thisWeek.planned))
    return { kind: 'done', eyebrow, title: last.name ? t('{0}, done', last.name) : t('Workout done'), sub: bits.join(' · '), glyph: 'check', cta: t('See it'), open: 'today', action: 'history' }
  }
  if (routines.length) {
    const exCount = routines.reduce((n, r) => n + (r.ex || []).length, 0)
    const sub = exCount ? tn('{0} exercise', '{0} exercises', exCount) : ''
    return { kind: 'train', eyebrow, title: routines.map(r => r.name).join(' + '), sub, glyph: 'dumbbell', cta: t('Start'), open: 'today', action: 'start' }
  }
  // A rest day says when you train next, the way the Today screen does.
  let next = null
  for (let i = 1; i <= 7 && !next; i++) {
    const d = addDays(iso, i)
    const rs = effectiveRoutines(S, d).filter(r => (r.ex || []).length)
    if (rs.length) next = { iso: d, name: rs.map(r => r.name).join(' + ') }
  }
  const sub = next ? t('Next: {0} · {1}', next.name, cap(fmtDay(next.iso, { weekday: 'long' }))) : (S.routines.length ? '' : t('Set up your plan in Telos'))
  return { kind: 'rest', eyebrow, title: t('Rest day'), sub, glyph: 'moon', cta: t('Plan'), open: 'today', action: 'plan' }
}

/**
 * The week around a date as seven dots: done (a workout that day), today, planned (a session on
 * the plan still to come) or off. A planned day that went by without a workout reads as off,
 * never as a miss: the widget shows what you did, not what you did not.
 */
export function weekOf(S, iso) {
  const ws = weekStartOf(S)
  const d0 = noon(iso)
  d0.setDate(d0.getDate() - weekDayOffset(d0.getDay(), ws))
  const done = new Set(S.workouts.map(w => w.d))
  const dots = []
  for (let i = 0; i < 7; i++) {
    const d = new Date(d0); d.setDate(d0.getDate() + i)
    const di = isoOf(d)
    const planned = effectiveRoutines(S, di).length > 0
    const state = done.has(di) ? (di === iso ? 'today-done' : 'done') : di === iso ? 'today' : planned && di > iso ? 'plan' : 'off'
    dots.push({ l: upper(fmtDay(di, { weekday: 'narrow' })), s: state })
  }
  const { done: n, planned } = weekTally(S, iso)
  return { eyebrow: upper(t('This week')), done: n, planned, label: planned ? t('{0} of {1}', n, planned) : String(n), dots }
}

/**
 * Weeks in a row with at least one workout, counted back from the week of `iso`. The week still
 * under way does not break it while it has nothing yet: there is time left to keep it.
 */
export function streakAt(S, iso) {
  if (!S.workouts.length) return 0
  const ws = weekStartOf(S)
  const weeks = new Set(S.workouts.filter(w => w.d <= iso).map(w => weekKey(w.d, ws)))
  let n = 0
  for (let i = 0; i < 520; i++) {
    if (weeks.has(weekKey(addDays(iso, -7 * i), ws))) n++
    else if (i > 0) break
  }
  return n
}

/**
 * The streak widget: the weeks kept, and a ring for this week toward keeping it. A broken streak
 * is not news to rub in: with nothing to keep it reads as a new week and a fresh start.
 */
export function streakOf(S, iso) {
  const weeks = streakAt(S, iso)
  const { done, planned } = weekTally(S, iso)
  const goal = planned || 1
  const frac = Math.max(0, Math.min(1, done / goal))
  const left = Math.max(0, goal - done)
  if (!weeks) {
    return { eyebrow: upper(t('New week')), big: '0', unit: t('of {0}', goal), frac: 0, line: tn('A fresh start. {0} to go.', 'A fresh start. {0} to go.', goal) }
  }
  const line = left ? tn('{0} more keeps it going', '{0} more keep it going', left) : t('This week is done')
  return { eyebrow: upper(t('Week streak')), big: String(weeks), unit: tn('week', 'weeks', weeks), frac, line }
}

/**
 * Recovery on a date: the share of the big muscles that are ready, and which are fresh and which
 * still resting, two names each. Read in the morning of that date, so a later entry shows the
 * recovery the days in between bring.
 */
export function recoveryOf(S, iso, opts = {}) {
  const at = opts.now != null && isoOf(new Date(opts.now)) === iso ? opts.now : new Date(iso + 'T08:00:00').getTime()
  const bw = S.bodyweight?.length ? S.bodyweight[S.bodyweight.length - 1] : null
  const fatigue = fatigueOf(S.workouts, at, { bodyweightKg: bw ? (S.unit === 'lb' ? bw.w * LB_TO_KG : bw.w) : null, unit: S.unit })
  const r = readinessOf(fatigue)
  const name = slug => t(MUSCLE_NAME[slug] || slug)
  const by = state => MAJOR_MUSCLES.filter(m => fatigueStateOf(Math.max(0, Number(fatigue[m]) || 0)) === state)
  const fresh = by(FATIGUE_STATES.READY)
  const resting = [...by(FATIGUE_STATES.FATIGUED), ...by(FATIGUE_STATES.RECOVERING)]
  const two = list => list.slice(0, 2).map(name).join(', ')
  if (!r.trained) return { eyebrow: upper(t('Recovery')), pct: 100, big: '100%', small: t('ready'), fresh: t('Fully rested'), resting: '' }
  return {
    eyebrow: upper(t('Recovery')),
    pct: r.pct,
    big: r.pct + '%',
    small: t('ready'),
    fresh: fresh.length ? t('Fresh: {0}', two(fresh)) : '',
    resting: resting.length ? t('Resting: {0}', two(resting)) : '',
  }
}

/**
 * The body-weight widget: the last weigh-in, how it moved over the week, and the last fourteen as
 * a line between 0 (lightest) and 1 (heaviest). null-free: with no weigh-in it asks for one.
 */
export function weightOf(S) {
  const list = (S.bodyweight || []).filter(b => b && Number.isFinite(Number(b.w)))
  const unit = S.unit === 'lb' ? 'lb' : 'kg'
  if (!list.length) return { eyebrow: upper(t('Body weight')), big: '', unit, delta: '', line: t('Log your first weigh-in'), points: [] }
  const last = list[list.length - 1]
  const delta = weightDelta(list)
  const vals = list.slice(-14).map(b => Number(b.w))
  const lo = Math.min(...vals), hi = Math.max(...vals)
  const points = vals.length > 1 ? vals.map(v => (hi === lo ? 0.5 : Math.round(1000 * (v - lo) / (hi - lo)) / 1000)) : []
  return {
    eyebrow: upper(t('Body weight')),
    big: fmtNum(Number(last.w)),
    unit,
    delta: delta == null ? '' : `${delta > 0 ? '+' : '−'}${fmtNum(Math.abs(delta))} ${unit} · ${t('7 days')}`,
    line: '',
    points,
  }
}

const exTitle = id => (EXIDX[id] ? exerciseNameText(EXIDX[id]) : '')

/**
 * The live part of the rest-timer widget: the exercise whose next set comes after this rest, which
 * set that is, and its weight and reps. The countdown itself is the phone's (RestTimerService);
 * this is only the text around it. null with no session.
 */
export function restOf(S, timer) {
  const a = S.active
  if (!a || !Array.isArray(a.entries) || a.editingWorkoutId) return null
  const entries = a.entries
  let idx = timer && Number.isInteger(timer.forIdx) ? timer.forIdx : Number.isInteger(a.cur) ? a.cur : 0
  let e = entries[idx]
  // A rest after an exercise's last set leads into the next exercise with a set to do.
  if (!e || !(e.sets || []).some(s => !s.done)) {
    const j = entries.findIndex((x, i) => i > idx && (x.sets || []).some(s => !s.done))
    const k = j >= 0 ? j : entries.findIndex(x => (x.sets || []).some(s => !s.done))
    if (k >= 0) { idx = k; e = entries[k] }
  }
  if (!e) return { eyebrow: upper(t('In progress')), title: a.name || t('Workout'), next: '' }
  const sets = e.sets || []
  const n = sets.findIndex(s => !s.done)
  const set = n >= 0 ? sets[n] : null
  const unit = S.unit === 'lb' ? 'lb' : 'kg'
  let next = ''
  if (set && Number(set.r) > 0) next = Number(set.w) > 0 ? t('Next: {0}', `${fmtNum(Number(set.w))} ${unit} × ${set.r}`) : t('Next: {0}', `× ${set.r}`)
  const setLabel = n >= 0 ? t('Set {0} of {1}', n + 1, sets.length) : ''
  const name = exTitle(e.id) || e.name || a.name || t('Workout')
  return {
    eyebrow: upper(timer && !timer.ready ? [t('Rest'), setLabel].filter(Boolean).join(' · ') : [t('In progress'), setLabel].filter(Boolean).join(' · ')),
    title: name,
    next,
  }
}

/**
 * Everything the widgets show, for the phone to keep. `timer` is the rest countdown (store/useUI),
 * used only for the words around it.
 */
export function buildWidgetSnapshot(S, { now = Date.now(), timer = null } = {}) {
  const today = isoOf(new Date(now))
  const days = {}
  for (let i = 0; i < WIDGET_DAYS; i++) {
    const iso = addDays(today, i)
    days[iso] = { today: todayOf(S, iso), week: weekOf(S, iso), streak: streakOf(S, iso), recovery: recoveryOf(S, iso, { now }) }
  }
  return {
    v: 1,
    at: now,
    look: widgetLookOf(S),
    days,
    weight: weightOf(S),
    rest: restOf(S, timer),
    labels: {
      start: t('Start'),
      resume: t('Resume'),
      open: t('Open Telos'),
      setup: t('Open Telos once to fill this in.'),
      ready: upper(t('Ready when you are')),
      log: t('Log'),
    },
  }
}

// Exposed for tests: how many days a snapshot spans.
export const _DAY = DAY
