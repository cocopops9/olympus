// Telos home-screen widgets, the app's side of the bridge (android WidgetsPlugin.java).
//
// The widgets read nothing themselves: whenever what they show could have changed (a set ticked, a
// weigh-in, the plan edited, a rest started) the app hands the native side a fresh snapshot from
// lib/widgets.js. Debounced, since a session changes the state at every tap, and flushed at once
// when a rest starts or the app goes to the background, which is when the widgets are looked at.
// A tap on a widget comes back as an 'open' event naming where to go (widgetRoute).
//
// Android app only. Everywhere else every call here is a no-op that answers "not supported".
import { MOBILE, isAndroid } from './mobile.js'
import { buildWidgetSnapshot } from './widgets.js'

const DEBOUNCE_MS = 1500

// Registered once, carried in an object: a Capacitor plugin proxy answers `then`, so a promise
// resolved with the bare proxy never settles (see lib/rest-alert.js).
let pluginP = null
const plugin = () => pluginP || (pluginP = (async () => {
  if (!MOBILE || !(await isAndroid())) return null
  const { registerPlugin } = await import('@capacitor/core')
  return { Widgets: registerPlugin('Widgets') }
})().catch(() => null))

/** Whether this is the Android app, which has the widgets. */
export async function widgetsSupported() {
  return !!(await plugin())
}

/** { pin, placed: { today: n, … } }: whether the launcher can add one from the app, and what is placed. */
export async function widgetInfo() {
  const p = await plugin()
  if (!p) return { pin: false, placed: {} }
  try { return await p.Widgets.info() } catch { return { pin: false, placed: {} } }
}

/** Asks the launcher to add one widget; it shows its own confirmation. Resolves whether it asked. */
export async function pinWidget(kind) {
  const p = await plugin()
  if (!p) return false
  try { return !!(await p.Widgets.pin({ kind }))?.ok } catch { return false }
}

/** Hands the widgets what they show now. */
export async function pushWidgets(S, timer = null, now = Date.now()) {
  const p = await plugin()
  if (!p || !S) return false
  try {
    await p.Widgets.update({ snapshot: buildWidgetSnapshot(S, { now, timer }) })
    return true
  } catch { return false }
}

/**
 * Where a widget tap goes: a route, or one of the two actions a route cannot express (start
 * today's session, log a weigh-in). Unknown targets land on Today.
 */
export const WIDGET_ROUTES = {
  today: '/home', plan: '/plan', progress: '/stats', muscles: '/muscles', body: '/body',
  workout: '/workout', history: '/history',
}
export function widgetRoute(target) {
  if (target === 'start' || target === 'weigh') return { action: target }
  return { path: WIDGET_ROUTES[target] || '/home' }
}

let started = false
/**
 * Keeps the widgets current for as long as the app runs.
 * `getS`/`getTimer` read the store and the rest timer; `subscribe(fn)` calls fn on any change of
 * either and returns nothing; `onOpen(target)` handles a tap on a widget.
 */
export function initWidgetSync({ getS, getTimer, subscribe, onOpen }) {
  if (!MOBILE || started) return
  started = true
  let timerId = null
  let lastS = null, lastRest = null
  const flush = () => {
    if (timerId) { clearTimeout(timerId); timerId = null }
    const S = getS()
    if (!S) return
    lastS = S
    pushWidgets(S, getTimer()).catch(() => {})
  }
  const later = () => {
    if (timerId) clearTimeout(timerId)
    timerId = setTimeout(flush, DEBOUNCE_MS)
  }
  plugin().then(p => {
    if (!p) return
    flush()
    subscribe(() => {
      const tm = getTimer()
      const rest = tm && !tm.ready ? `${tm.forIdx}:${tm.endsAt || ''}:${!!tm.paused}` : null
      // A rest that just started (or ended) goes over at once: the phone is about to be put away.
      if (rest !== lastRest) { lastRest = rest; flush(); return }
      if (getS() !== lastS) later()
    })
    document.addEventListener('visibilitychange', () => {
      // Away: whatever is pending goes now. Back: a new day may have started meanwhile.
      if (document.visibilityState === 'hidden') { if (timerId) flush() } else flush()
    })
    p.Widgets.addListener('open', ev => { if (ev?.target) onOpen(ev.target) }).catch?.(() => {})
  }).catch(() => {})
}
