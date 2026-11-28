import { useEffect, useRef, useState } from 'react'
import { fmtVol, isoOf, todayISO, MONTHS, weekStartOf, weekDayOffset, startOfWeek } from '../lib/format.js'
import { workoutDay, workoutDuration, workoutVolume } from '../lib/history.js'
import { t, tn } from '../lib/i18n.js'
import { tappable } from '../lib/use-sheet-keyboard.js'
import { Segmented } from './ui.jsx'
import { dayNoteOf, dayNoteLine } from '../lib/day-notes.js'

const normalizeMetric = value => value === 'vol' ? 'vol' : 'time'

// Legacy records without entries only have the cached volume available. Current records are
// always recomputed from their completed sets so unit changes and warm-up/per-side rules stay
// authoritative.
const volumeOf = (w, S) => {
  if (Array.isArray(w?.entries)) return Math.max(0, Number(workoutVolume(w, S)) || 0)
  const volume = Number(w?.vol)
  return Number.isFinite(volume) ? Math.max(0, volume) : 0
}

// GitHub-style activity heatmap, shaded by the selected time or volume metric per day.
// Without `year` it is the last 53 weeks up to today; with one (Stats → Activity → Year, which
// pages back through years) it is that calendar year, January to December, the days of the
// neighbouring years in its first and last column left blank.
export default function Heatmap({ S, onDay, metric: selectedMetric, onMetricChange, hideMetric = false, year }) {
  const wrapRef = useRef(null)
  const [localMetric, setLocalMetric] = useState(() => normalizeMetric(selectedMetric ?? S?.heatmapMetric))
  // The strip opens on today when today is in it, otherwise on its latest weeks.
  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const now = wrap.querySelector('.hm-c.today')
    if (!now?.getBoundingClientRect || !wrap.getBoundingClientRect) { wrap.scrollLeft = wrap.scrollWidth; return }
    const into = now.getBoundingClientRect().left - wrap.getBoundingClientRect().left + wrap.scrollLeft
    wrap.scrollLeft = Math.max(0, into - wrap.clientWidth + 48)
  }, [year])

  const metric = normalizeMetric(selectedMetric ?? localMetric)
  const metricValue = metric === 'vol' ? 'vol' : 'min'
  const changeMetric = value => {
    const next = normalizeMetric(value)
    if (selectedMetric == null) setLocalMetric(next)
    onMetricChange?.(next)
  }

  const agg = {}
  ;(S.workouts || []).forEach(w => {
    const day = workoutDay(w)
    if (!day) return
    const a = agg[day] = agg[day] || { n: 0, vol: 0, min: 0 }
    a.n++
    a.vol += volumeOf(w, S)
    a.min += Math.max(0, Math.round(workoutDuration(w) / 60000))
  })
  const values = Object.values(agg).map(a => a[metricValue]).filter(v => v > 0).sort((a, b) => a - b)
  const q = p => (values.length ? values[Math.min(values.length - 1, Math.floor(p * values.length))] : 0)
  const t1 = q(0.25), t2 = q(0.5), t3 = q(0.75)
  const level = a => !a ? 0 : !a[metricValue] ? 1 : a[metricValue] >= t3 ? 4 : a[metricValue] >= t2 ? 3 : a[metricValue] >= t1 ? 2 : 1

  const today = new Date(); today.setHours(12, 0, 0, 0)
  const ws = weekStartOf(S)
  const yearMode = Number.isInteger(year)
  const end = yearMode ? startOfWeek(`${year}-12-31`, ws) : new Date(today)
  if (!yearMode) end.setDate(today.getDate() - weekDayOffset(today.getDay(), ws))
  const start = yearMode ? startOfWeek(`${year}-01-01`, ws) : new Date(end)
  if (!yearMode) start.setDate(end.getDate() - 52 * 7)
  const lastCol = Math.round((end - start) / (7 * 86400000))

  const dayLabels = Array(7).fill(null)
  dayLabels[weekDayOffset(1, ws)] = 'Mon'
  dayLabels[weekDayOffset(3, ws)] = 'Wed'
  dayLabels[weekDayOffset(5, ws)] = 'Fri'

  const months = [], cols = []
  let lastMonth = -1
  for (let wk = 0; wk <= lastCol; wk++) {
    const colStart = new Date(start); colStart.setDate(start.getDate() + wk * 7)
    const mo = colStart.getMonth()
    if (yearMode) {
      // A month is named over the column holding its first day.
      const first = Array.from({ length: 7 }, (_, d) => { const x = new Date(colStart); x.setDate(colStart.getDate() + d); return x })
        .find(x => x.getDate() === 1 && x.getFullYear() === year)
      months.push(<span key={wk}>{first ? t(MONTHS[first.getMonth()]) : ''}</span>)
    } else {
      const showM = mo !== lastMonth && colStart.getDate() <= 7 && wk < 51
      months.push(<span key={wk}>{showM ? t(MONTHS[mo]) : ''}</span>)
      if (colStart.getDate() <= 7) lastMonth = mo
    }
    const cells = []
    for (let d = 0; d < 7; d++) {
      const day = new Date(colStart); day.setDate(colStart.getDate() + d)
      const key = isoOf(day)
      if (yearMode && day.getFullYear() !== year) { cells.push(<div key={d} className="hm-c out" aria-hidden="true" />); continue }
      const a = agg[key]
      // A day off with a note (#261): outlined, its note in the tooltip, and tappable like a
      // trained day so the note can be read (and changed) on a phone too.
      const note = !a && dayNoteOf(S, key)
      const cls = 'hm-c l' + level(a) + (note ? ' noted' : '') + (key === todayISO() ? ' today' : '') + (day > today ? ' future' : '')
      cells.push(<div key={d} className={cls}
        title={key + (a ? ` · ${tn('{0} workout', '{0} workouts', a.n)} · ${t('{0} min', a.min)} · ${fmtVol(a.vol, S.unit)}` : note ? ` · ${dayNoteLine(note, t)}` : '')}
        {...tappable(a || note ? () => onDay?.(key) : undefined)} />)
    }
    cols.push(<div key={wk} className="hm-col">{cells}</div>)
  }

  return <>
    {!hideMetric && <Segmented value={metric} onChange={changeMetric}
      options={[{ value: 'time', label: t('Time') }, { value: 'vol', label: t('Volume') }]} />}
    <div className="hm-wrap" ref={wrapRef} data-swipe-ignore>
      <div className="hm-months" style={{ marginInlineStart: 30 }}>{months}</div>
      <div className="hm-body">
        <div className="hm-days">{dayLabels.map((lbl, i) => <span key={i}>{lbl ? t(lbl) : ''}</span>)}</div>
        <div className="hm-grid">{cols}</div>
      </div>
    </div>
    <div className="hm-legend">{t(metric === 'vol' ? 'Less volume' : 'Less time')} <div className="hm-c l0" /><div className="hm-c l1" /><div className="hm-c l2" /><div className="hm-c l3" /><div className="hm-c l4" /> {t(metric === 'vol' ? 'More volume' : 'More time')}</div>
  </>
}
