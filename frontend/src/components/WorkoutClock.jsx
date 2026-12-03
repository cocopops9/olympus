// Olympus: the clock of the workout in progress (lib/workout-clock.js), in the workout header.
// The play/pause button stops and restarts it; tapping the time opens a sheet to pause, to set
// the duration so far, or to set when the workout started.
import { useEffect, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { elapsedOf, fmtClock, isPaused, pauseClock, resumeClock, setElapsed, setStart as setStartOf } from '../lib/workout-clock.js'
import { durationCheck, expectedMinutes } from '../lib/duration-check.js'
import { Button, Stepper } from './ui.jsx'
import Icon from './Icon.jsx'
import Elapsed from './Elapsed.jsx'
import Kronos from './Kronos.jsx'
import Atlas from './Atlas.jsx'
import { workoutVolume } from '../lib/history.js'
import { fmtNum } from '../lib/format.js'
import '../workout-clock.css'

const edit = fn => useStore.getState().update(s => { if (s.active) fn(s.active) })
export const togglePause = () => edit(a => (isPaused(a) ? resumeClock(a) : pauseClock(a)))

const two = n => String(n).padStart(2, '0')
const timeOf = ms => { const d = new Date(ms); return two(d.getHours()) + ':' + two(d.getMinutes()) }

function ClockSheet({ close }) {
  const A = useStore(s => s.S.active)
  const [, tick] = useState(0)
  useEffect(() => { const iv = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(iv) }, [])
  if (!A) return null
  const paused = isPaused(A)
  const min = Math.floor(elapsedOf(A) / 60000)
  // A start typed as a time of day is today's, or yesterday's when that time has not come yet.
  const setStart = hhmm => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm)
    if (!m) return
    const d = new Date(A.start)
    d.setHours(+m[1], +m[2], 0, 0)
    let at = d.getTime()
    const limit = isPaused(A) ? A.pausedAt : Date.now()
    if (at > limit) at -= 86400000
    edit(a => setStartOf(a, at))
  }
  return <div className="wclock-sheet">
    <h3 style={{ marginBottom: 4 }}>{t('Workout time')}</h3>
    <p className="small muted" style={{ marginTop: 0 }}>{t('The time saved with the workout is the time trained: pauses are left out.')}</p>
    <div className={'wclock-big' + (paused ? ' paused' : '')}><Elapsed active={A} /></div>
    <div className="wclock-state small muted">{paused ? t('Paused') : t('Running')}</div>
    <Button variant={paused ? 'primary' : 'tinted'} icon={paused ? 'play' : 'pause'} onClick={togglePause}>{paused ? t('Resume the clock') : t('Pause the clock')}</Button>
    <div style={{ height: 16 }} />
    <Stepper label={t('Duration so far')} unit={t('min')} value={min} step={1} min={0} max={24 * 60} decimal={false}
      onChange={v => edit(a => setElapsed(a, Math.round(v) * 60000 + (elapsedOf(a) % 60000)))} />
    <label className="wclock-start">
      <span>{t('Started at')}</span>
      <input className="input" type="time" value={timeOf(A.start)} onChange={e => setStart(e.target.value)} />
    </label>
    <div style={{ height: 18 }} />
    <Button variant="primary" onClick={close}>{t('Done')}</Button>
  </div>
}

/**
 * The clock looks wrong for the work logged (lib/duration-check.js): far too short, as when the
 * workout is logged after the training, or far too long, as when the clock was left running.
 * The sheet says what the sets would usually take and lets the athlete keep the clock as it is or
 * set the time it really took. Either answer is final for the session (active.clockOk). A time
 * set here also stops the clock, so it does not keep counting while the log is finished.
 */
function DurationCheckSheet({ close, restSec }) {
  const A = useStore(s => s.S.active)
  const [initial] = useState(() => (A ? durationCheck(A, elapsedOf(A), restSec) : null))
  const [min, setMin] = useState(() => (initial ? expectedMinutes(initial.expectedSec) : 0))
  if (!A || !initial) return null
  const est = expectedMinutes(initial.expectedSec)
  const keep = () => { edit(a => { a.clockOk = true }); close() }
  const save = () => {
    edit(a => {
      pauseClock(a)
      setElapsed(a, Math.max(1, Math.round(min)) * 60000)
      a.clockOk = true
    })
    close()
  }
  return <div className="wclock-sheet">
    <h3 style={{ marginBottom: 4 }}>{t('Does this time look right?')}</h3>
    <p className="small muted" style={{ marginTop: 0 }}>
      {initial.status === 'long'
        ? t('The clock shows {0}, but the sets logged usually take about {1} min. Was it left running?', fmtClock(elapsedOf(A)), est)
        : t('The clock shows {0}, but the sets logged usually take about {1} min. Did you log the workout after training?', fmtClock(elapsedOf(A)), est)}
    </p>
    <Stepper label={t('Real duration')} unit={t('min')} value={min} step={1} min={1} max={24 * 60} decimal={false} onChange={v => setMin(Math.round(v))} />
    <p className="small muted" style={{ margin: '6px 0 12px' }}>{t('Saving this time stops the clock.')}</p>
    <Button variant="primary" onClick={save}>{t('Save this time')}</Button>
    <div style={{ height: 8 }} />
    <Button variant="tinted" onClick={keep}>{t('The clock is right')}</Button>
  </div>
}

export const durationCheckSheet = restSec => useUI.getState().openSheet(close => <DurationCheckSheet close={close} restSec={restSec} />)

/**
 * The "!" beside the workout time while the time looks wrong for the sets logged. It checks again
 * every 15 s as well as on every change to the session, since the verdict moves with the clock.
 */
export function DurationFlag({ active, restSec }) {
  const [, tick] = useState(0)
  useEffect(() => { const iv = setInterval(() => tick(n => n + 1), 15000); return () => clearInterval(iv) }, [])
  const { status } = durationCheck(active, elapsedOf(active), restSec)
  if (status === 'ok') return null
  return <button type="button" className="wclock-warn" onClick={() => durationCheckSheet(restSec)}
    aria-label={t('Does this time look right?')} title={t('Does this time look right?')}>!</button>
}

export const workoutClockSheet = () => useUI.getState().openSheet(close => <ClockSheet close={close} />)

/** The clock in the workout header: play/pause, and the time that opens the sheet. */
export function HeaderClock({ active }) {
  const paused = isPaused(active)
  return <span className="wclock">
    <button className={'wclock-pp' + (paused ? ' paused' : '')} onClick={togglePause}
      aria-label={paused ? t('Resume the clock') : t('Pause the clock')} title={paused ? t('Resume the clock') : t('Pause the clock')}>
      <Icon name={paused ? 'play' : 'pause'} />
    </button>
    <button className="wclock-t" onClick={workoutClockSheet} aria-label={t('Workout time') + ' ' + fmtClock(elapsedOf(active))}><Elapsed active={active} /></button>
  </span>
}

/**
 * Olympus: the time and the volume of the workout in progress, big, under its name. The time
 * runs beside a stopwatch (its hand held while the clock is paused) and opens the clock's sheet; the
 * volume is that of the sets checked off so far (warm-ups left out, as everywhere), beside Atlas.
 */
export function WorkoutStats({ active, unit }) {
  const paused = isPaused(active)
  const S = useStore(s => s.S)
  const vol = workoutVolume(active, S)
  // Up to six digits ("123.456 kg") fit whole; past that the number steps down a size rather than
  // being cut to "5,0…".
  const volText = fmtNum(Math.round(vol))
  return <div className="wstats">
    <div className={'wstat time' + (paused ? ' paused' : '')} role="group" aria-label={t('Workout time')}>
      <Kronos paused={paused} size={40} />
      <button type="button" className="wstat-b" style={{ border: 0, background: 'none', padding: 0, color: 'inherit', font: 'inherit', textAlign: 'start', cursor: 'pointer' }}
        onClick={workoutClockSheet} aria-label={t('Workout time') + ' ' + fmtClock(elapsedOf(active))}>
        <span className="wstat-v"><Elapsed active={active} /></span>
        <span className="wstat-l">{paused ? t('Paused') : t('Time')}</span>
      </button>
      <DurationFlag active={active} restSec={S.restSec} />
      <button className={'wclock-pp' + (paused ? ' paused' : '')} onClick={togglePause}
        aria-label={paused ? t('Resume the clock') : t('Pause the clock')} title={paused ? t('Resume the clock') : t('Pause the clock')}>
        <Icon name={paused ? 'play' : 'pause'} />
      </button>
    </div>
    <div className="wstat vol" role="group" aria-label={t('Total volume')}>
      <Atlas size={40} />
      <span className="wstat-b">
        <span className={'wstat-v' + (volText.length > 7 ? ' long' : '')}>{volText}<small style={{ fontSize: 14, fontWeight: 600, marginInlineStart: 3 }}>{unit}</small></span>
        <span className="wstat-l">{t('Total volume')}</span>
      </span>
    </div>
  </div>
}
