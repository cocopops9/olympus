// Olympus: "Write it": a workout or a whole plan written as text, read by Hercules or Athena and
// turned into routines (lib/plan-text.js). Two steps in one sheet: the text (with the coach who
// reads it), then what the coach made of it, to check before saving. Every exercise shows what it
// was matched to in the catalogue, with its rest, ramp sets and note; one that matched nothing,
// only roughly, or a line the coach left out, is marked and opens the exercise picker. A single
// workout can start right away or be kept as a routine. A plan is saved as one plan: with dates,
// it becomes the week being trained, each session on its date and its rest days marked; with
// weekdays only, it goes on the weekly plan. Undo puts everything back.
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { socialReady } from '../lib/social.js'
import { herculesStatus, COACH_IDS } from '../lib/hercules.js'
import { askPlanText, draftOf, pickFor, answerDoubt, draftIssues, takenDays, savePlan, planSnapshot, routineOf, draftUsable, sameNamed, scheduleKind, replacedWeek, PLAN_TEXT_MAX } from '../lib/plan-text.js'
import { exLine } from '../lib/history.js'
import { speedUnitOf } from '../lib/speed.js'
import { fmtRest } from '../lib/duration.js'
import { DAYS, DAYN, weekOrder, weekStartOf, fmtDate } from '../lib/format.js'
import { t, tn, exerciseNameFor } from '../lib/i18n.js'
import { track } from '../lib/telemetry.js'
import { exercisePicker, confirmSheet, startUnsavedRoutine } from '../sheets.jsx'
import { Avatar, coachName, statusOf, setCached, errorText } from './Hercules.jsx'
import { Button, TextArea, TextField, Switch } from './ui.jsx'
import Icon from './Icon.jsx'
import '../plan-text.css'

const DRAFT_KEY = 'olympus_plan_text'
const readText = () => { try { return localStorage.getItem(DRAFT_KEY) || '' } catch { return '' } }
const keepText = v => { try { if (v) localStorage.setItem(DRAFT_KEY, v); else localStorage.removeItem(DRAFT_KEY) } catch { /* only a convenience */ } }

// What the picker searches for a line the coach left out: its exercise name, without the "C2"
// label in front or the sets after the colon.
const searchOf = it => (it.left ? it.said.split(':')[0].replace(/^[A-Z]\d*\s+/, '').trim() : it.said)

// The coach was not sure: its question, the exercises it could be, and "as read". The item
// cannot be saved until one is picked: asking is the point (better a tap than a wrong exercise).
function Doubt({ it, by, onAnswer, onPick }) {
  return <div className="pt-doubt" role="group" aria-label={t('{0} asks', coachName(by))}>
    <div className="pt-doubt-q"><Icon name="help" /><span><b>{coachName(by)}:</b> {it.doubt}</span></div>
    <div className="pt-doubt-a">
      {(it.options || []).map(ex => <button key={ex.id || ex.n} type="button" className={'chip nocap' + (it.ex?.id === ex.id ? ' on' : '')}
        onClick={() => onAnswer(ex)}><span className="capitalize">{exerciseNameFor(ex)}</span></button>)}
      {!(it.options || []).length && it.ex && <button type="button" className="chip nocap on" onClick={() => onAnswer(it.ex)}>{t('Yes, as read')}</button>}
      <button type="button" className="chip nocap" onClick={onPick}>{t('Something else…')}</button>
    </div>
  </div>
}

function Item({ it, S, by, onPick, onDrop, onAnswer }) {
  const name = it.ex ? (it.make ? it.ex.n : exerciseNameFor(it.ex)) : it.said
  const extra = it.ex && it.cfg ? [
    it.cfg.restSec > 0 ? t('{0} rest', fmtRest(it.cfg.restSec)) : '',
    it.cfg.warmupSets > 0 ? tn('{0} warm-up set', '{0} warm-up sets', it.cfg.warmupSets) : '',
  ].filter(Boolean) : []
  return <div className={'pt-item' + (!it.ex ? ' missing' : !it.sure ? ' guess' : '')}>
    <button type="button" className="pt-item-main" onClick={onPick}
      aria-label={it.ex ? t('Change {0}', name) : t('Choose an exercise for “{0}”', it.said)}>
      <span className={'pt-item-n' + (it.left ? '' : ' capitalize')}>{it.sg && <span className="pt-ss" title={t('Superset')}>{it.ss}</span>}{name}</span>
      {it.ex
        ? <span className="pt-item-s">{[it.make ? `${it.cfg.sets || 1} × ${it.cfg.min} min` : exLine({ id: it.ex.id, ...it.cfg }, S.unit, speedUnitOf(S)), ...extra].join(' · ')}</span>
        : <span className="pt-item-s">{it.left ? t('Left out by {0}. Tap to choose the exercise.', coachName(by)) : t('Not found in the catalogue. Tap to choose one.')}</span>}
      {it.ex && it.note ? <span className="pt-item-s pt-item-note">{it.note}</span> : null}
      {it.make && <span className="pt-item-s pt-said">{t('A new exercise of yours')}</span>}
      {it.ex && !it.sure && <span className="pt-item-s pt-said">{t('You wrote: {0}. Check it.', it.said)}</span>}
    </button>
    {!it.ex || !it.sure ? <Icon name="warning" className="pt-warn" /> : null}
    <button type="button" className="iconbtn pt-drop" onClick={onDrop} aria-label={t('Remove {0}', name)}><Icon name="xmark" /></button>
    {it.doubt && <Doubt it={it} by={by} onAnswer={onAnswer} onPick={onPick} />}
  </div>
}

function Days({ days, order, onToggle }) {
  return <div className="pt-days" role="group" aria-label={t('Weekdays')}>
    {order.map(d => <button key={d} type="button" className={'pt-day' + (days.includes(d) ? ' on' : '')} aria-pressed={days.includes(d)}
      aria-label={t(DAYN[d])} onClick={() => onToggle(d)}>{t(DAYS[d])}</button>)}
  </div>
}

function PlanText({ close }) {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const user = useStore(s => s.user)
  const uidOf = user?.id
  const [text, setText] = useState(readText)
  const [ons, setOns] = useState(() => Object.fromEntries(COACH_IDS.map(id => [id, statusOf(uidOf, id)])))
  const [coach, setCoach] = useState('hercules')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [draft, setDraft] = useState(null)
  const [by, setBy] = useState('hercules')
  const [schedule, setSchedule] = useState(true)
  const [replace, setReplace] = useState(true)
  const gone = useRef(false)
  useEffect(() => () => { gone.current = true }, [])

  // Which coaches this server has, and how many messages each has left today.
  useEffect(() => {
    for (const id of COACH_IDS) {
      if (statusOf(uidOf, id)) continue
      herculesStatus(id).then(st => { setCached(uidOf, id, st); if (!gone.current) setOns(o => ({ ...o, [id]: st })) }, () => {})
    }
  }, [uidOf])
  // Telos: one Coach reads it. The athena id is the same Coach on another model, used only when the
  // main one is off on this server — never offered as a second choice.
  const available = COACH_IDS.filter(id => ons[id]?.on).slice(0, 1)
  useEffect(() => { if (available.length && !available.includes(coach)) setCoach(available[0]) }, [available.join(), coach])
  const status = ons[coach]
  const checking = COACH_IDS.some(id => !ons[id])

  const read = async () => {
    const said = text.trim()
    if (!said || busy) return
    if (status && status.left === 0) { setErr(errorText({ data: { code: 'hercules-limit' } }, coachName(coach))); return }
    setBusy(true); setErr('')
    keepText(said)
    track('plantext.read')
    try {
      const res = await askPlanText(said, coach, useStore.getState().S)
      if (gone.current) return
      if (status) { const st = { ...status, left: res.left }; setCached(uidOf, coach, st); setOns(o => ({ ...o, [coach]: st })) }
      setBy(coach)
      setDraft(draftOf(res.plan, useStore.getState().S.customEx || [], res.missed || []))
    } catch (e) {
      if (gone.current) return
      if (e?.data?.code === 'hercules-limit') { const st = { ...(status || {}), left: 0 }; setCached(uidOf, coach, st); setOns(o => ({ ...o, [coach]: st })) }
      setErr(e?.data?.code === 'plan-text-unclear'
        ? t('{0} could not find a workout in that text. Write the exercises with their sets and reps, like “Bench press 4x8 80 kg”.', coachName(coach))
        : errorText(e, coachName(coach)))
    } finally { if (!gone.current) setBusy(false) }
  }

  const order = weekOrder(weekStartOf(S))
  const editSession = (rk, fn) => setDraft(d => ({ ...d, sessions: d.sessions.map(r => (r.key === rk ? fn(r) : r)) }))
  const editItem = (rk, ik, fn) => editSession(rk, r => ({ ...r, items: r.items.map(it => (it.key === ik ? fn(it) : it)) }))
  // The picker opens on a search for what was written; with a rough match, its muscle comes first.
  const pick = (rk, it) => {
    const picker = exercisePicker(ex => { editItem(rk, it.key, cur => (cur.doubt ? answerDoubt(cur, ex) : pickFor(cur, ex))); picker.close() },
      { title: it.ex ? t('Change exercise') : t('Choose an exercise'), like: it.ex && !it.sure ? it.ex.id : undefined, query: it.ex && !it.sure ? undefined : searchOf(it) })
  }
  const drop = (rk, ik) => editSession(rk, r => ({ ...r, items: r.items.filter(it => it.key !== ik) }))
  const toggleDay = (rk, d) => editSession(rk, r => ({ ...r, days: r.days.includes(d) ? r.days.filter(x => x !== d) : [...r.days, d].sort() }))

  if (draft) {
    const { missing, guesses, left, doubts } = draftIssues(draft)
    // A question of the coach still open holds the plan back: the answer decides what is saved.
    const usable = draftUsable(draft) && !doubts
    const kind = scheduleKind(draft)
    const same = sameNamed(S, draft)
    const isPlan = draft.kind === 'plan'
    const save = () => {
      const s = useStore.getState().S
      const sched = isPlan && schedule
      const days = sched ? takenDays(s, draft) : []
      const running = sched ? replacedWeek(s, draft) : null
      const go = () => {
        const before = planSnapshot(useStore.getState().S)
        let res = { ids: [] }
        update(st => { res = savePlan(st, draft, { schedule: sched, replace }) })
        track('plantext.save')
        keepText('')
        close()
        const said = sched && kind === 'dates'
          ? t('Plan saved: {0}', draft.name)
          : tn('{0} routine added', '{0} routines added', res.ids.length)
        useUI.getState().toast(said, { action: t('Undo'), onAction: () => update(st => { Object.assign(st, structuredClone(before)) }) })
      }
      if (running) {
        confirmSheet({
          title: t('Start this plan?'),
          message: t('It takes the place of the week running now: {0}.', running.label || t('Rotation')),
          confirmText: t('Start the plan'),
          onConfirm: go,
        })
        return
      }
      if (!days.length) { go(); return }
      confirmSheet({
        title: t('Replace those days?'),
        message: t('{0} already have a routine. Your routines stay; only those days of the weekly plan change.', new Intl.ListFormat(undefined).format(days.map(d => t(DAYN[d])))),
        confirmText: t('Replace'),
        onConfirm: go,
      })
    }
    const first = draft.sessions.find(r => !r.rest)
    const startNow = () => {
      const r = first && routineOf(first)
      if (!r?.ex.length || first.items.some(it => it.make)) return
      track('plantext.start')
      keepText('')
      close()
      startUnsavedRoutine(r)
    }
    return <div className="pt">
      <div className="pt-head">
        <Avatar size="sm" coach={by} />
        <div className="grow">
          <h3>{isPlan ? t('Your plan') : t('Your workout')}</h3>
          <div className="small muted">{t('Read by {0}. Check it, then save.', coachName(by))}</div>
        </div>
      </div>
      {isPlan && <TextField className="pt-rname" value={draft.name} maxLength={40} aria-label={t('Name')}
        onChange={e => { const v = e.target.value; setDraft(d => ({ ...d, name: v })) }} />}
      {draft.comment && <p className="pt-comment">{draft.comment}</p>}
      {doubts > 0 && <p className="pt-note pt-note-q"><Icon name="help" />{tn('{1} has {0} question for you before saving.', '{1} has {0} questions for you before saving.', doubts, coachName(by))}</p>}
      {(missing > 0 || guesses > 0 || left > 0) && <p className="pt-note"><Icon name="warning" />
        {[left ? t('Lines left out: {0}', left) : null, missing ? t('Not found: {0}', missing) : null, guesses ? t('To check: {0}', guesses) : null].filter(Boolean).join(' · ')}
        {'. '}{t('Tap one to choose the right exercise.')}</p>}
      {draft.sessions.map(r => r.rest
        ? <div key={r.key} className="pt-restday"><Icon name="moon" /><span>{[r.date ? fmtDate(r.date, true) : '', t('Rest day')].filter(Boolean).join(' · ')}</span></div>
        : <section key={r.key} className="pt-routine">
          {r.date && <div className="pt-date"><Icon name="calendar" />{fmtDate(r.date, true)}</div>}
          <TextField className="pt-rname" value={r.name} maxLength={40} aria-label={t('Routine name')}
            onChange={e => { const v = e.target.value; editSession(r.key, x => ({ ...x, name: v })) }} />
          {isPlan && !draft.dated && <Days days={r.days} order={order} onToggle={d => toggleDay(r.key, d)} />}
          {r.note && <p className="small muted pt-snote">{r.note}</p>}
          {r.items.map(it => <Item key={it.key} it={it} S={S} by={by} onPick={() => pick(r.key, it)} onDrop={() => drop(r.key, it.key)}
            onAnswer={ex => editItem(r.key, it.key, cur => answerDoubt(cur, ex))} />)}
          {!r.items.length && <p className="small muted">{t('No exercises left.')}</p>}
        </section>)}
      {same.length > 0 && <div className="pt-sched"><span className="grow">{t('Update the routines with the same name')}
        <span className="small muted pt-same">{same.map(x => x.name).join(', ')}</span></span>
        <Switch checked={replace} onChange={setReplace} aria-label={t('Update the routines with the same name')} /></div>}
      {isPlan && kind !== 'none' && <div className="pt-sched"><span className="grow">{kind === 'dates' ? t('Put it on its dates') : t('Put them on these weekdays')}</span>
        <Switch checked={schedule} onChange={setSchedule} aria-label={kind === 'dates' ? t('Put it on its dates') : t('Put them on these weekdays')} /></div>}
      <div className="pt-actions">
        {isPlan
          ? <Button variant="primary" icon="clipboard" disabled={!usable} onClick={save}>{t('Save the plan')}</Button>
          : <>
            <Button variant="primary" icon="play" disabled={!usable || first?.items.some(it => it.make)} onClick={startNow}>{t('Start now')}</Button>
            <Button variant="tinted" icon="clipboard" disabled={!usable} onClick={save}>{t('Save as routine')}</Button>
          </>}
        <Button variant="plain" icon="pencil" onClick={() => setDraft(null)}>{t('Back to the text')}</Button>
      </div>
    </div>
  }

  return <div className="pt">
    <h3>{t('Write a workout or a plan')}</h3>
    <p className="small muted" style={{ marginTop: -4 }}>{t('Write or paste it the way you would in a note, in any language. Your coach turns it into routines you can check before saving.')}</p>
    {available.length > 1 && <div className="pt-coaches" role="radiogroup" aria-label={t('Who reads it')}>
      {available.map(id => <button key={id} type="button" role="radio" aria-checked={coach === id} className={'pt-coach' + (coach === id ? ' on' : '')} onClick={() => setCoach(id)}>
        <Avatar size="sm" coach={id} badge={false} /><span>{coachName(id)}</span>
      </button>)}
    </div>}
    {/* The example's lines are kept apart by bars in the string, so it is one key for translators. */}
    <TextArea className="pt-text" rows={9} maxLength={PLAN_TEXT_MAX} value={text} disabled={busy}
      placeholder={t('Push day|Bench press 4x6-8 80 kg|Incline dumbbell press 3x10|Lateral raises 3x15, superset with triceps pushdown 3x12||Pull day (Thursday)|Pull-ups 4x8|...').split('|').join('\n')}
      onChange={e => { setText(e.target.value); setErr('') }} />
    {err && <p className="pt-err" role="alert">{err}</p>}
    {!checking && !available.length && <p className="pt-err">{t('The Coach is not available on this server.')}</p>}
    <div className="pt-actions">
      <Button variant="primary" icon="sparkles" disabled={busy || !text.trim() || !available.length} onClick={read}>
        {busy ? t('{0} is reading…', coachName(coach)) : t('Turn it into routines')}
      </Button>
    </div>
    {status && status.on && <p className="small muted pt-left">{t('It uses one message of {0}. Left today: {1}', coachName(coach), status.left)}</p>}
  </div>
}

/** Whether "Write it" can be offered: a server account, on a server where a coach is not known to be off. */
export const planTextReady = user => socialReady(user) && !COACH_IDS.every(id => statusOf(user?.id, id)?.on === false)

export const planTextSheet = () => {
  const user = useStore.getState().user
  if (!planTextReady(user)) { useUI.getState().toast(t('Sign in to a Telos account to have your coach read it.')); return }
  useUI.getState().openSheet(close => <PlanText close={close} />)
}
