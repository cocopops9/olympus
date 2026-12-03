// Telos: the first run (docs/dev/TELOS.md, "Onboarding"). Five questions, one a screen, then the
// plan built from the answers and one action: start the first workout. What decides the plan is
// lib/onboarding.js; this is the screens.
//
// Why it is shaped this way — each choice is a known, well-replicated effect:
//  - value before anything is asked of you: no account, no permission, until the plan exists;
//  - one question a screen, three or four answers each, a default already picked, and a bar that
//    fills: short steps, little to weigh, and the pull of a goal that is nearly reached;
//  - the days and the reminder time picked here, ahead of time (implementation intentions);
//  - the plan shown being put together for a moment before it appears (the labour illusion), and
//    called theirs, built from their answers (the IKEA effect);
//  - one clear first action at the end, a workout today, with a quiet way out to look around.
// Everything can be skipped, and "I already have a plan" leaves at once with nothing changed.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useOnboarding } from '../store/useOnboarding.js'
import { t, dateLocale, exerciseNameFor } from '../lib/i18n.js'
import { DAYS, DAYN, localTZ } from '../lib/format.js'
import { EXIDX } from '../lib/exercises.js'
import { DEFAULT_ANSWERS, REMIND_AT, applyOnboarding, cleanDays, needsOnboarding } from '../lib/onboarding.js'
import { syncReminder, MOBILE } from '../lib/mobile.js'
import { DEFAULT_SERVER } from '../lib/app-info.js'
import { openAccountSheet } from './MobileOnboarding.jsx'
import { planCopy, startFlow } from '../sheets.jsx'
import Icon from '../components/Icon.jsx'
import '../onboarding.css'

// Whether the first run is on screen: opened by the app for a new profile, closed by the flow.
export { useOnboarding }

/**
 * Opens the first run once, for a profile that needs it (lib/onboarding.js needsOnboarding), as
 * soon as the app is ready. `allowed` is false under tests and in the demo, and while something
 * else owns the screen (the phone's server pairing).
 */
export function useOnboardingGate({ ready, allowed }) {
  const S = useStore(s => s.S)
  const due = ready && allowed && needsOnboarding(S)
  useEffect(() => { if (due) useOnboarding.setState({ open: true }) }, [due])
  return useOnboarding(s => s.open)
}

const QUESTIONS = ['goal', 'level', 'days', 'place', 'remind']
const MARK = <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="11" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeDasharray="54 69.1" transform="rotate(-90 16 16)" /><circle cx="9.04" cy="7.49" r="2.6" fill="currentColor" /></svg>
const clock = hhmm => { const [h, m] = hhmm.split(':').map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString(dateLocale(), { hour: 'numeric', minute: '2-digit' }) }
const calm = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export default function Onboarding() {
  const nav = useNavigate()
  const update = useStore(s => s.update)
  const [step, setStep] = useState('hello')
  const [a, setA] = useState({ ...DEFAULT_ANSWERS })
  const [plan, setPlan] = useState(null)
  const [built, setBuilt] = useState(0)
  const top = useRef(null)
  const qi = QUESTIONS.indexOf(step)
  const set = (k, v) => setA(x => ({ ...x, [k]: v }))
  useEffect(() => { top.current?.focus?.({ preventScroll: true }); window.scrollTo?.(0, 0) }, [step])

  const close = to => { useOnboarding.setState({ open: false }); if (to) nav(to) }
  const leave = () => {
    // "I already have a plan" / "Skip": nothing planned, never asked again, Today as it is.
    update(s => { s.onboarding = { skipped: true, at: Date.now() }; s.hints = { ...(s.hints || {}), welcomed: true } })
    close('/home')
  }
  const next = () => setStep(qi < 0 ? QUESTIONS[0] : qi < QUESTIONS.length - 1 ? QUESTIONS[qi + 1] : 'build')
  const back = () => setStep(qi <= 0 ? 'hello' : QUESTIONS[qi - 1])

  // Building: the plan is written at once; the three lines tick over a short moment so it is
  // seen being made. With reduced motion it is shown made.
  useEffect(() => {
    if (step !== 'build') return
    let made = null
    update(s => { made = applyOnboarding(s, a, { names: { home: t('Home'), body: t('Body weight') }, tz: localTZ() }) })
    setPlan(made)
    if (REMIND_AT[a.remind] && MOBILE) syncReminder({ ...useStore.getState().S }, true).catch(() => {})
    if (calm()) { setBuilt(3); setStep('ready'); return }
    const timers = [500, 1000, 1500].map((ms, i) => setTimeout(() => setBuilt(i + 1), ms))
    timers.push(setTimeout(() => setStep('ready'), 2100))
    return () => timers.forEach(clearTimeout)
  }, [step])   // eslint-disable-line react-hooks/exhaustive-deps

  const OPTIONS = {
    goal: [
      { v: 'muscle', icon: 'arm', title: t('Build muscle'), sub: t('Size and shape, set by set.') },
      { v: 'strength', icon: 'barbell', title: t('Get stronger'), sub: t('Heavier on the big lifts, week by week.') },
      { v: 'fit', icon: 'heart', title: t('Get fit and healthy'), sub: t('Feel better, move better, and keep it up.') },
      { v: 'fat', icon: 'flame', title: t('Lose fat'), sub: t('Keep your strength while you lean out.') },
    ],
    level: [
      { v: 'new', icon: 'sunrise', title: t('Just starting'), sub: t('New to lifting, or back after a long break.') },
      { v: 'some', icon: 'steps', title: t('A year or two'), sub: t('You know your way around the main lifts.') },
      { v: 'seasoned', icon: 'trophy', title: t('Several years'), sub: t('You already train to a plan.') },
    ],
    place: [
      { v: 'gym', icon: 'barbell', title: t('A full gym'), sub: t('Barbells, machines, the lot.') },
      { v: 'home', icon: 'dumbbell', title: t('At home, with dumbbells'), sub: t('Dumbbells, a bench, maybe bands.') },
      { v: 'body', icon: 'figureRun', title: t('Body weight only'), sub: t('No equipment, anywhere.') },
    ],
    remind: [
      { v: 'morning', icon: 'sunrise', title: t('Morning'), sub: clock(REMIND_AT.morning) },
      { v: 'midday', icon: 'sun', title: t('Midday'), sub: clock(REMIND_AT.midday) },
      { v: 'evening', icon: 'moon', title: t('Evening'), sub: clock(REMIND_AT.evening) },
      { v: 'off', icon: 'bellSlash', title: t('No reminders'), sub: null },
    ],
  }
  const COPY = {
    goal: [t('What brings you to Telos?'), t('Your goal shapes your plan and how it moves you forward.')],
    level: [t('How long have you been lifting?'), t('So your first weeks are hard enough, and never too hard.')],
    days: [t('Which days can you train?'), t('Picking your days now makes them much easier to keep.')],
    place: [t('Where do you train?'), t('Every exercise is fitted to what you have.')],
    remind: [t('When should we remind you?'), t('A gentle nudge on training days. Change it any time in Settings.')],
  }
  const days = cleanDays(a.days)

  if (step === 'hello') return <div className="onb onb-hello">
    <div className="onb-hero">
      <div className="onb-tile">{MARK}</div>
      <div className="onb-word">telos</div>
      <h1 ref={top} tabIndex={-1}>{t('Train on purpose.')}</h1>
      <p>{t('Five quick questions, and a plan built around you.')}</p>
    </div>
    <div className="onb-foot">
      <button type="button" className="btn primary onb-cta" onClick={next}>{t('Get started')}</button>
      <button type="button" className="btn ghost" onClick={leave}>{t('I already have a plan')}</button>
    </div>
  </div>

  if (step === 'build') return <div className="onb onb-build" role="status" aria-live="polite">
    <div className="onb-spin">{MARK}</div>
    <h1 ref={top} tabIndex={-1}>{t('Building your plan…')}</h1>
    <ul className="onb-ticks">
      {[t('Matching your goal'), t('Fitting your equipment'), t('Placing it on your days')].map((line, i) =>
        <li key={i} className={built > i ? 'on' : ''}><span className="onb-tick"><Icon name="check" /></span>{line}</li>)}
    </ul>
  </div>

  // A guest's plan lives on this device: the plan screen offers to keep it in an account, below
  // the one action that matters now (the first workout comes first, the account after).
  const guest = !useStore.getState().user
  const save = () => { close(); if (MOBILE && DEFAULT_SERVER) openAccountSheet('signup'); else nav('/settings/account') }
  if (step === 'ready' && plan) return <Ready plan={plan} days={days} remind={a.remind} top={top} onSave={guest ? save : null}
    onStart={() => { close('/home'); startFlow([plan.routines[0].id]) }}
    onExplore={() => close('/home')} />

  // a question
  const [q, why] = COPY[step]
  return <div className="onb onb-q">
    <div className="onb-top">
      <button type="button" className="iconbtn" onClick={back} aria-label={t('Back')}><Icon name="chevronLeft" /></button>
      <div className="onb-bar" role="progressbar" aria-valuemin={1} aria-valuemax={QUESTIONS.length} aria-valuenow={qi + 1}
        aria-label={t('Step {0} of {1}', qi + 1, QUESTIONS.length)}>
        {QUESTIONS.map((k, i) => <i key={k} className={i <= qi ? 'on' : ''} />)}
      </div>
      <button type="button" className="onb-skip" onClick={leave}>{t('Skip')}</button>
    </div>
    <div className="onb-eyebrow">{t('Step {0} of {1}', qi + 1, QUESTIONS.length)}</div>
    <h1 ref={top} tabIndex={-1}>{q}</h1>
    <p className="onb-why">{why}</p>

    {step === 'days' ? <>
      <div className="onb-days" role="group" aria-label={q}>
        {[1, 2, 3, 4, 5, 6, 0].map(d => {
          const on = days.includes(d)
          return <button key={d} type="button" className={'onb-day' + (on ? ' on' : '')} aria-pressed={on} aria-label={t(DAYN[d])}
            onClick={() => set('days', on ? days.filter(x => x !== d) : [...days, d])}>{t(DAYS[d])}</button>
        })}
      </div>
      <div className="onb-count">{days.length ? t('{0} days per week', days.length) : t('Pick at least one day.')}</div>
    </> : <div className="onb-opts" role="radiogroup" aria-label={q}>
      {OPTIONS[step].map(o => <button key={o.v} type="button" role="radio" aria-checked={a[step] === o.v}
        className={'onb-opt' + (a[step] === o.v ? ' on' : '')} onClick={() => set(step, o.v)}>
        <span className="onb-oi"><Icon name={o.icon} /></span>
        <span className="onb-ot"><b>{o.title}</b>{o.sub && <span>{o.sub}</span>}</span>
        <span className="onb-radio" aria-hidden="true" />
      </button>)}
    </div>}

    <div className="onb-foot">
      <button type="button" className="btn primary onb-cta" onClick={next} disabled={step === 'days' && !days.length}>{t('Continue')}</button>
    </div>
  </div>
}

function Ready({ plan, days, remind, top, onStart, onExplore, onSave }) {
  const copy = planCopy(plan.planId)
  const first = plan.routines[0]
  const names = useMemo(() => first.ex.map(e => EXIDX[e.id] ? exerciseNameFor(EXIDX[e.id]) : e.id), [first])
  const routineOn = d => plan.routines.find(r => plan.week[d]?.[0] === r.id)
  return <div className="onb onb-ready">
    <div className="onb-eyebrow acc">{t('Your plan is ready')}</div>
    <h1 ref={top} tabIndex={-1}>{copy?.name}</h1>
    <p className="onb-why">{copy?.about}</p>

    <div className="card onb-week">
      {[1, 2, 3, 4, 5, 6, 0].map(d => {
        const r = routineOn(d)
        return <div key={d} className={'onb-wd' + (r ? ' on' : '')}>
          <span>{t(DAYS[d])}</span>
          {/* each routine by its letter in the plan, A, B, C…, its name on hover and to readers */}
          <i title={r?.name} aria-label={r?.name}>{r ? 'ABCD'[plan.routines.indexOf(r)] : ''}</i>
        </div>
      })}
    </div>

    <div className="card onb-first">
      <div className="onb-eyebrow">{t('First session')}</div>
      <h2>{first.name}</h2>
      <ol>{names.slice(0, 4).map((n, i) => <li key={i}><span className="capitalize">{n}</span><em>{first.ex[i].sets} × {first.ex[i].reps}</em></li>)}</ol>
      {names.length > 4 && <div className="muted small">+{names.length - 4}</div>}
    </div>
    {REMIND_AT[remind] && <div className="onb-note"><Icon name="bell" />{t('Reminder at {0} on {1}', clock(REMIND_AT[remind]), new Intl.ListFormat(dateLocale(), { style: 'narrow' }).format(days.map(d => t(DAYS[d]))))}</div>}

    {onSave && <div className="onb-note onb-save"><Icon name="cloud" /><span>{t('Your plan is saved on this device. An account keeps it on all your devices.')}</span>
      <button type="button" className="link" onClick={onSave}>{t('Create account')}</button></div>}

    <div className="onb-foot">
      <button type="button" className="btn primary onb-cta" onClick={onStart}><Icon name="play" />{t('Start your first workout')}</button>
      <button type="button" className="btn ghost" onClick={onExplore}>{t('Explore first')}</button>
    </div>
  </div>
}
