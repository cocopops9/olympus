// A finished workout as a picture to share (#453), on Instagram first of all. Three steps, so the
// part that decides what the card says and where it goes is testable without a canvas:
//   workoutCardModel  — what the card says: name, date, duration, sets, volume, the best set of
//                       each exercise (new bests first) and how hard each muscle was worked
//   layoutWorkoutCard — where everything goes, given a way to measure text
//   drawWorkoutCard   — paints a layout onto a 2D canvas context
// Nothing here stores anything; the workout is read, never written. components/ShareWorkout.jsx
// is the sheet that previews and shares it.
import { sessionSections, workoutVolume, workoutDuration, workoutDay, doneUnits, setLabel } from './history.js'
import { setLabelParts, isPlainPair } from './set-label-parts.js'
import { EXIDX } from './exercises.js'
import { isWarmupRow } from './workout-model.js'
import { MUSCLES, INERT, levelsOf, loadOfWorkouts } from './muscles.js'
import { fmtDate, fmtDur, fmtNum, fmtVol, capWords } from './format.js'
import { t, exerciseNameClass } from './i18n-core.js'

export const CARD_WIDTH = 1080
/** Where the app is installed from: the site's install section, for Android and iPhone alike. */
export const INSTALL_URL = 'https://cocopops9.github.io/olympus/#install'
// As printed on the card, short enough to type: the front page leads to the same place.
export const INSTALL_LABEL = 'cocopops9.github.io/olympus'

/**
 * The two shapes Instagram takes. `top` and `bottom` are kept free of anything that has to be
 * read: over a story Instagram draws the profile and the reply bar, and Meta's own guidance is to
 * leave 14 % (about 250 px) at the top and 20 % (about 340 px) at the bottom of 1080 × 1920. A
 * 4:5 post has nothing drawn over it. `frieze` is the height of the scene at the top, and
 * `key` closes the picture with a strip of Greek key at the foot: the space between it and the
 * panel is where a story's Link sticker fits.
 */
export const CARD_FORMATS = {
  story: { width: CARD_WIDTH, height: 1920, top: 300, bottom: 340, frieze: 428, key: true },
  post: { width: CARD_WIDTH, height: 1350, top: 64, bottom: 64, frieze: 300 },
}
const PAD = 72
const PANEL_H = 230
const SECTION_GAP = 36
const ROW_H = 68
const HERO_MIN = 400
const STAT_COL = 300
const STAT_ROW_H = 140
const STAT_SIZE = 76
const BODY_GAP = 28
const TITLE_SIZE = 84
const TITLE_LINES = 2
/** The most exercise lines a card without the bodies lists. */
export const MAX_LINES = 7
/** With the bodies, which are what the eye goes to first and need the room. */
export const MAX_LINES_WITH_MAP = 3

/**
 * What the card says. `unit` is the profile's, `nameOf(entry)` the exercise's display name: the
 * same pair "Copy as text" takes (workoutText). Sets are work sets, as the volume is: warm-ups are
 * left out of both, the way they are left out of records and progression everywhere else. A
 * per-side set counts once per side, as the workout screen counts it. `levels` is the finish
 * summary's muscle map for this one session (levelsOf over loadOfWorkouts), null when no set
 * reached a muscle the map can show: a card of only cardio has nothing to shade.
 */
export function workoutCardModel(w, { unit, nameOf, speedUnit }) {
  const entries = w.entries || []
  const sets = entries.reduce((n, e) => n + (e.sets || []).reduce((m, s) => m + (isWarmupRow(s) ? 0 : doneUnits(s)), 0), 0)
  // One line per exercise in the order the sheet lists them, each named once: a combined session
  // can hold the same lift twice. New bests come first.
  const prs = new Set(w.prs || [])
  const lines = []
  for (const i of sessionSections(entries).flatMap(section => section.units).flat()) {
    const entry = entries[i]
    const best = entry && bestSet(entries.filter(e => e.id === entry.id).flatMap(e => e.sets || []))
    if (!best || lines.some(l => l.id === entry.id)) continue
    const name = nameOf(entry)
    lines.push({ id: entry.id, name: exerciseNameClass(EXIDX[entry.id]) ? capWords(name) : name, set: setText(entry, best, unit, speedUnit), record: prs.has(entry.id) })
  }
  const day = workoutDay(w)
  const ms = workoutDuration(w)
  const volume = w.vol ?? workoutVolume(w)
  const levels = levelsOf(loadOfWorkouts([w]))
  return {
    title: w.name || t('Workout'),
    date: day ? fmtDate(day, true, true) : '',
    // Imported history has no clock and a run lifts nothing: what is not known or does not apply
    // is left out rather than shown as 0.
    stats: [
      ...(ms >= 60000 ? [{ label: t('Duration'), value: fmtDur(ms) }] : []),
      { label: t('Sets'), value: fmtNum(sets) },
      ...(volume > 0 ? [{ label: t('Volume'), value: fmtVol(volume, unit) }] : []),
    ],
    lines: [...lines.filter(l => l.record), ...lines.filter(l => !l.record)].map(({ name, set, record }) => ({ name, set, record })),
    levels: MUSCLES.some(m => levels[m] > 0) ? levels : null,
  }
}
// The set to name an exercise by: the heaviest finished work set, more reps on a tie; without
// weight, the most reps or the longest.
function bestSet(sets) {
  const done = sets.filter(s => !isWarmupRow(s) && doneUnits(s) > 0)
  const rank = s => [s.w || 0, s.r || 0, s.min || 0, s.sec || 0]
  const beats = (a, b) => { const x = rank(a), y = rank(b); const i = x.findIndex((v, k) => v !== y[k]); return i >= 0 && x[i] > y[i] }
  return done.reduce((best, s) => (!best || beats(s, best) ? s : best), null)
}
// The set as the history words it, with the unit a reader outside the app needs ("60 kg × 8") and
// without the effort marks (RIR, failure), which only mean something in the athlete's own log.
function setText(entry, set, unit, speedUnit) {
  const { rir, rpe, failure, ...plain } = set
  const label = setLabel(entry.id, plain, entry.target, speedUnit)
  const parts = setLabelParts(label)
  if (!isPlainPair(parts)) return parts.length === 1 && parts[0].r != null && parts[0].w == null ? `${parts[0].r} ${t('reps')}` : label
  return `${parts[0].w} ${unit}${parts[0].tag ? ' ' + parts[0].tag : ''} × ${parts[0].r}`
}

// Greedy word wrap to `max` lines; the last line that does not fit is cut with an ellipsis.
// A word wider than the line on its own (a long German compound) is cut too, never overflowed.
export function wrapText(text, width, measure, max) {
  const words = String(text || '').split(/\s+/).filter(Boolean)
  const lines = []
  let line = ''
  for (let i = 0; i < words.length; i++) {
    const next = line ? line + ' ' + words[i] : words[i]
    if (measure(next) <= width) { line = next; continue }
    if (line) lines.push(line)
    line = words[i]
    if (lines.length === max) break
  }
  if (line && lines.length < max) lines.push(line)
  const rest = lines.join(' ').length < words.join(' ').length
  return lines.map((l, i) => (i === lines.length - 1 && (rest || measure(l) > width) ? ellipsize(l, width, measure) : l))
}
function ellipsize(text, width, measure) {
  let s = text
  while (s && measure(s + '…') > width) s = s.slice(0, -1)
  return s.trimEnd() + '…'
}

// The largest size up to `max` at which `text` fits `width`: a 12,345.5 kg volume shrinks to fit
// its tile rather than running into the next one.
function fitSize(text, width, measure, weight, max, min = 28) {
  let size = max
  while (size > min && measure(text, weight, size) > width) size -= 2
  return size
}

/**
 * Where everything goes. `format` is one of CARD_FORMATS. `measure(text, weight, size)` returns a
 * width in pixels: the canvas's measureText in the app, a fake in the tests. `rtl` mirrors the
 * card for Arabic. `map` is `{ aspect }`, one body view's height over its width, or null to leave
 * the bodies out; a model without levels has none either way.
 *
 * The install panel is placed first, at the foot of the safe area, because it is the part that
 * must never be covered or pushed out; the title goes at the top, and the bodies and the exercise
 * lines share what is left. Returns the canvas size and a flat list of items for drawWorkoutCard.
 */
export function layoutWorkoutCard(model, { measure, format = 'story', rtl = false, map = null }) {
  const { width, height, top, bottom, frieze, key } = CARD_FORMATS[format] || CARD_FORMATS.story
  const inner = width - PAD * 2
  const items = []
  // `x` counts from the reading side, so the same numbers lay out both directions.
  const at = (x, w = 0) => (rtl ? width - PAD - x - w : PAD + x)
  const text = (str, x, y, size, weight, color, extra) => items.push({ kind: 'text', text: str, x: at(x), y, size, weight, color, ...extra })

  items.push({ kind: 'frieze', x: 0, y: 0, w: width, h: frieze })

  if (key) items.push({ kind: 'key', x: 0, y: height - 56, w: width, h: 32 })

  // The install panel.
  const panelY = height - bottom - PANEL_H
  const qr = PANEL_H - 32
  items.push({ kind: 'panel', x: PAD, y: panelY, w: inner, h: PANEL_H })
  items.push({ kind: 'qr', x: at(16, qr), y: panelY + 16, size: qr })
  const ctaX = qr + 52
  const ctaW = inner - ctaX - 36
  const cta = wrapText(t('Train with me on Olympus'), ctaW, s => measure(s, 800, 44), 2)
  const ctaY = panelY + (PANEL_H - cta.length * 54 - 58) / 2 + 42
  cta.forEach((line, i) => text(line, ctaX, ctaY + i * 54, 44, 800, 'onAcc'))
  text(INSTALL_LABEL, ctaX, ctaY + cta.length * 54 + 6, fitSize(INSTALL_LABEL, ctaW, measure, 600, 36), 600, 'onAcc', { ltr: true })

  // The brand, with the date across from it.
  let y = top
  items.push({ kind: 'logo', x: at(0, 88), y, size: 88 })
  text('OLYMPUS', 108, y + 59, 42, 800, 'label')
  if (model.date) {
    const size = fitSize(model.date, inner - 108 - measure('OLYMPUS', 800, 42) - 40, measure, 500, 34, 24)
    text(model.date, inner - measure(model.date, 500, size), y + 57, size, 500, 'label2')
  }
  y += 88 + 40

  for (const line of wrapText(model.title, inner, s => measure(s, 800, TITLE_SIZE), TITLE_LINES)) {
    y += TITLE_SIZE
    text(line, 0, y, TITLE_SIZE, 800, 'label')
    y += 12
  }
  y += 40

  // What is left between the title and the panel is shared by the bodies and the exercise lines:
  // the bodies keep at least HERO_MIN, the lines are dropped from the end until both fit.
  const free = panelY - SECTION_GAP - y
  const withMap = !!(map && model.levels)
  const statsH = withMap ? HERO_MIN : STAT_ROW_H
  const maxRows = Math.max(0, Math.floor((free - statsH - SECTION_GAP) / ROW_H))
  const rows = model.lines.slice(0, Math.min(maxRows, withMap ? MAX_LINES_WITH_MAP : MAX_LINES))
  const rowsH = rows.length ? rows.length * ROW_H + SECTION_GAP : 0

  if (withMap) {
    // The numbers stacked on the reading side, the bodies filling the other.
    const bodiesW = inner - STAT_COL - 24
    const h = Math.min(free - rowsH, (bodiesW - BODY_GAP) / 2 * map.aspect)
    const w = h / map.aspect
    const left = STAT_COL + 24 + (bodiesW - w * 2 - BODY_GAP) / 2
    // Slack is spread around the hero instead of left as one hole above the panel.
    y += Math.max(0, free - rowsH - h) / 2
    items.push({ kind: 'glow', x: at(left, w * 2 + BODY_GAP) + w + BODY_GAP / 2, y: y + h * 0.4, r: h * 0.85 })
    items.push({ kind: 'map', view: 'front', x: at(left, w), y, w, h })
    items.push({ kind: 'map', view: 'back', x: at(left + w + BODY_GAP, w), y, w, h })
    const step = h / model.stats.length
    model.stats.forEach((stat, i) => {
      const mid = y + step * (i + 0.5)
      text(stat.value, 0, mid + 14, fitSize(stat.value, STAT_COL, measure, 800, STAT_SIZE), 800, 'label')
      text(fitLine(stat.label, STAT_COL, measure, 600, 32), 0, mid + 58, 32, 600, 'acc')
    })
    y += h
  } else {
    const col = inner / Math.max(1, model.stats.length)
    y += Math.max(0, free - rowsH - STAT_ROW_H) / 2
    model.stats.forEach((stat, i) => {
      text(stat.value, col * i, y + 76, fitSize(stat.value, col - 28, measure, 800, STAT_SIZE), 800, 'label')
      text(fitLine(stat.label, col - 28, measure, 600, 32), col * i, y + 122, 32, 600, 'acc')
    })
    y += STAT_ROW_H
  }

  // One line per exercise, new bests first with their trophy.
  if (rows.length) y += SECTION_GAP
  for (const row of rows) {
    const base = y + 46
    items.push({ kind: 'rule', x: PAD, y, w: inner, h: 2 })
    const indent = row.record ? 52 : 0
    if (row.record) items.push({ kind: 'trophy', x: at(0, 38), y: base - 34, size: 38 })
    const setSize = fitSize(row.set, inner * 0.45, measure, 700, 36, 24)
    const setW = measure(row.set, 700, setSize)
    text(row.set, inner - setW, base, setSize, 700, row.record ? 'acc' : 'label', { ltr: true })
    text(fitLine(row.name, inner - indent - setW - 32, measure, 500, 36), indent, base, 36, 500, 'label')
    y += ROW_H
  }
  return { width, height, rtl, items }
}
const fitLine = (str, width, measure, weight, size) => wrapText(str, width, s => measure(s, weight, size), 1)[0] || ''

/* ---------- colours ---------- */

// "#rgb", "#rrggbb", "rgb(…)" or "rgba(…)" as [r, g, b, a]; null for anything else.
export function parseColor(value) {
  const s = String(value || '').trim()
  let m = s.match(/^#([0-9a-f]{3,8})$/i)
  if (m) {
    let h = m[1]
    if (h.length === 3 || h.length === 4) h = [...h].map(c => c + c).join('')
    if (h.length !== 6 && h.length !== 8) return null
    const n = i => parseInt(h.slice(i, i + 2), 16)
    return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1]
  }
  m = s.match(/^rgba?\(([^)]+)\)$/i)
  if (!m) return null
  const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(p => (p.endsWith('%') ? parseFloat(p) / 100 : parseFloat(p)))
  if (parts.length < 3 || parts.some(Number.isNaN)) return null
  return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1]
}
// CSS color-mix(in srgb, a p%, b): p of `a` over the rest of `b`, as an rgb() string. A canvas
// is handed plain rgb, so the card does not depend on how a WebView parses color-mix().
export function mixColor(a, b, p) {
  const x = parseColor(a)
  const y = parseColor(b)
  if (!x || !y) return x ? a : b
  const ch = i => Math.round(x[i] * p + y[i] * (1 - p))
  return `rgb(${ch(0)}, ${ch(1)}, ${ch(2)})`
}
/**
 * The muscle map's fills for the card, worked out the way index.css works them out for .bodymap:
 * the silhouette and an untouched muscle as a little label over the surface, levels 1–4 as more
 * and more accent over that. A semi-transparent label (the light theme's) is flattened onto the
 * surface first.
 */
export function mapColors({ label, surface, acc }) {
  const lab = parseColor(label)
  const flat = lab && lab[3] < 1 ? mixColor(`rgb(${lab[0]}, ${lab[1]}, ${lab[2]})`, surface, lab[3]) : label
  const base = mixColor(flat, surface, 0.11)
  return {
    sil: mixColor(flat, surface, 0.18),
    levels: [base, mixColor(acc, base, 0.32), mixColor(acc, base, 0.56), mixColor(acc, base, 0.78), acc],
  }
}

/* ---------- drawing ---------- */

// The trophy from components/Icon.jsx, on its 24×24 grid, so the card and the app agree.
const TROPHY = [
  'M7.6 4h8.8v4.6a4.4 4.4 0 0 1-8.8 0Z',
  'M7.6 5.6H4.9v1.5a3 3 0 0 0 2.9 3M16.4 5.6h2.7v1.5a3 3 0 0 1-2.9 3M12 13v3.4M8.6 20.4h6.8l-.7-4H9.3Z',
]
export const CARD_FONT = "-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,system-ui,sans-serif"

/** One body view's height over its width, from its `vb` ("minX minY width height"). */
export const viewAspect = view => {
  const [, , w, h] = String(view?.vb || '').split(/\s+/).map(Number)
  return w > 0 && h > 0 ? h / w : 1.76
}

/** The card's own colours: the picture leaves the app, so it wears the brand and not the theme. */
export const CARD_COLORS = { bg: '#0b0a08', label: '#fbf6ea', label2: '#b9ae97', surface: '#2a251b', acc: '#f2b51c', onAcc: '#1a1204', rule: 'rgba(251,246,234,.14)' }

/**
 * Paint a layout. `images` holds the pictures it needs, each optional: `logo`, `frieze` (the
 * month's scene) and `qr` (a canvas of one pixel per module). `map`, when the layout has bodies
 * in it, is `{ body, levels }`: body-paths.js geometry ({ front, back }) and the model's levels.
 */
export function drawWorkoutCard(ctx, layout, { images = {}, map = null, colors = CARD_COLORS, family = CARD_FONT } = {}) {
  const { width, height, rtl, items } = layout
  const shades = mapColors(colors)
  ctx.fillStyle = colors.bg
  ctx.fillRect(0, 0, width, height)
  ctx.textBaseline = 'alphabetic'
  for (const item of items) {
    if (item.kind === 'frieze') {
      if (images.frieze) drawFrieze(ctx, images.frieze, item, colors.bg)
    } else if (item.kind === 'key') {
      drawKey(ctx, item, colors.acc)
    } else if (item.kind === 'glow') {
      const glow = ctx.createRadialGradient(item.x, item.y, 0, item.x, item.y, item.r)
      glow.addColorStop(0, 'rgba(242,181,28,.20)')
      glow.addColorStop(1, 'rgba(242,181,28,0)')
      ctx.fillStyle = glow
      ctx.fillRect(item.x - item.r, item.y - item.r, item.r * 2, item.r * 2)
    } else if (item.kind === 'logo') {
      // The logo's file has a white ground: clipped round, as the app icon is.
      if (images.logo) {
        ctx.save()
        roundRect(ctx, item.x, item.y, item.size, item.size, item.size * 0.24)
        ctx.clip()
        ctx.drawImage(images.logo, item.x, item.y, item.size, item.size)
        ctx.restore()
      }
    } else if (item.kind === 'panel') {
      ctx.fillStyle = colors.acc
      roundRect(ctx, item.x, item.y, item.w, item.h, 36)
      ctx.fill()
    } else if (item.kind === 'qr') {
      ctx.fillStyle = '#fff'
      roundRect(ctx, item.x, item.y, item.size, item.size, 22)
      ctx.fill()
      if (images.qr) drawQr(ctx, images.qr, item)
    } else if (item.kind === 'rule') {
      ctx.fillStyle = colors.rule
      ctx.fillRect(item.x, item.y, item.w, item.h)
    } else if (item.kind === 'map') {
      const view = map?.body?.[item.view]
      if (view) drawView(ctx, view, item, map.levels, shades)
    } else if (item.kind === 'trophy') {
      ctx.save()
      ctx.translate(item.x, item.y)
      ctx.scale(item.size / 24, item.size / 24)
      ctx.strokeStyle = colors.acc
      ctx.lineWidth = 1.7
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      for (const d of TROPHY) ctx.stroke(new Path2D(d))
      ctx.restore()
    } else {
      // An address or "60 kg × 8" reads left to right in every language; only its anchor mirrors.
      ctx.direction = rtl && !item.ltr ? 'rtl' : 'ltr'
      ctx.textAlign = rtl ? 'right' : 'left'
      ctx.fillStyle = colors[item.color] || colors.label
      ctx.font = `${item.weight} ${item.size}px ${family}`
      ctx.fillText(item.text, item.x, item.y)
    }
  }
}
// The scene fills its band (cropped at the sides when the band is taller) and sinks into the
// background, so the brand under it starts on plain black.
function drawFrieze(ctx, image, box, bg) {
  const scale = Math.max(box.w / image.width, box.h / image.height)
  const sw = box.w / scale
  const sh = box.h / scale
  ctx.drawImage(image, (image.width - sw) / 2, (image.height - sh) / 2, sw, sh, box.x, box.y, box.w, box.h)
  const [r, g, b] = parseColor(bg)
  const fade = ctx.createLinearGradient(0, box.y, 0, box.y + box.h)
  fade.addColorStop(0, `rgba(${r},${g},${b},.35)`)
  fade.addColorStop(0.45, `rgba(${r},${g},${b},.45)`)
  fade.addColorStop(1, `rgba(${r},${g},${b},1)`)
  ctx.fillStyle = fade
  ctx.fillRect(box.x, box.y, box.w, box.h + 1)
}
// The running Greek key of components/Meander.jsx, on its 12 × 8 tile.
function drawKey(ctx, box, color) {
  const scale = box.h / 8
  const tile = new Path2D('M0 7.5H9.5V.5H3V5H6.5V3')
  ctx.save()
  ctx.globalAlpha = 0.55
  ctx.strokeStyle = color
  ctx.lineWidth = 1.1
  ctx.translate(box.x, box.y)
  ctx.scale(scale, scale)
  for (let x = 0; x < box.w / scale; x += 12) { ctx.stroke(tile); ctx.translate(12, 0) }
  ctx.restore()
}
// Whole pixels per module and no smoothing: a blurred edge is what makes a small code unreadable.
function drawQr(ctx, code, box) {
  const px = Math.floor(box.size / code.width)
  const size = px * code.width
  const inset = Math.floor((box.size - size) / 2)
  ctx.save()
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(code, box.x + inset, box.y + inset, size, size)
  ctx.restore()
}
function drawView(ctx, view, box, levels, shades) {
  const [minX, minY, vw, vh] = String(view.vb).split(/\s+/).map(Number)
  ctx.save()
  ctx.translate(box.x, box.y)
  ctx.scale(box.w / vw, box.h / vh)
  ctx.translate(-minX, -minY)
  ctx.fillStyle = shades.sil
  for (const slug of INERT) for (const d of view.p[slug] || []) ctx.fill(new Path2D(d))
  for (const slug of MUSCLES) {
    ctx.fillStyle = shades.levels[levels?.[slug] || 0]
    for (const d of view.p[slug] || []) ctx.fill(new Path2D(d))
  }
  ctx.restore()
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}
