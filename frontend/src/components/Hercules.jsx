// Telos: the Coach, the free AI coach (docs/dev/TELOS.md) — one Coach under the ids hercules and
// athena (lib/hercules.js theCoach), and any coaches of your own. It opens from You, from Plan and
// from the workout menu as a sheet (herculesSheet) and full screen (views/CoachAI.jsx). The server answers
// (api/hercules.js) with the person's own training as context (lib/hercules-context.js); every
// profile has a number of messages a day, shown in the chat's header. The conversations stay on
// the device (lib/hercules.js) and the menu in the chat lists them.
//
// Shown only to a profile with a server account on a server that has Hercules set up, never
// during a workout or over the sign-in and first-launch screens.
import { track } from '../lib/telemetry.js'
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, tn, getLang } from '../lib/i18n.js'
import { socialReady } from '../lib/social.js'
import { herculesStatus, askHercules, loadChats, saveChats, putChat, dropChat, lastCoach, setLastCoach, COACH_IDS, BOTH, chatBucket, theCoach } from '../lib/hercules.js'
import { suggestionsFor } from '../lib/hercules-context.js'
import { isOwn, ownCoach, askOwnCoach, loadOwnCoaches } from '../lib/own-coach.js'
import { ownCoachSheet } from './OwnCoach.jsx'
import { avatarUrl } from '../lib/god-avatars.js'
import { distillMemory } from '../lib/coach-memory.js'
import Icon from './Icon.jsx'
import '../hercules.css'
import { coachGoalsSheet } from './CoachGoals.jsx'
import { coachProfileOf, TRAINING_STYLES, PHASES } from '../lib/coach-profile.js'
import CoachActions from './CoachActions.jsx'
import { splitActions, isShown } from '../lib/coach-actions.js'
import { MicButton, VoiceModeButton } from './Voice.jsx'
import { canSpeak } from '../lib/voice.js'
import { calliopeSheet } from './Calliope.jsx'
import ExerciseDemo from './ExerciseDemo.jsx'
import { demoFor } from '../lib/exercise-ask.js'
import { richBlocks, inlineRuns } from '../lib/rich-text.js'
import { splitSpeech } from '../lib/speech-text.js'
import { useSwipeUpToExpand } from './swipe-sheet.js'
import CoachMark from './CoachMark.jsx'


// Telos: the built-in coach ids, each the one Coach (or the App guide), none with a portrait.
// The ids stay: conversations, daily limits and the server's settings are kept under them.
export const COACHES = {
  hercules: { name: 'Coach', portrait: null },
  athena: { name: 'Coach', portrait: null },
  chiron: { name: 'Coach', portrait: null },
  calliope: { name: 'App guide', portrait: null },
}
// A coach of your own (lib/own-coach.js): its name and portrait, read from this device.
const ownOf = id => (isOwn(id) ? ownCoach(useStore.getState().user?.id, id) : null)
// Chiron's name follows the language (Chirone, Quirón…); Hercules and Athena are kept as they are.
// Telos: one Coach (docs/dev/TELOS.md). Every built-in id is the Coach, except the guide; a coach
// of your own keeps its own name and picture.
export const coachName = id => (isOwn(id) ? ownOf(id)?.name || t('Coach') : id === 'calliope' ? t('App guide') : t('Coach'))
export const coachPortrait = id => (isOwn(id) ? avatarUrl(ownOf(id)?.avatar) : null)

// The status of each coach is asked once per profile and session, and again after each answer.
let cached = { uid: null, status: {} }
export const statusOf = (uid, coach) => (cached.uid === uid ? cached.status[coach] || null : null)
export const setCached = (uid, coach, status) => { cached = { uid, status: { ...(cached.uid === uid ? cached.status : {}), [coach]: status } } }
// Tests start from an empty status cache.
export const resetGreetingForTests = () => { cached = { uid: null, status: {} } }
// A coach of your own has no lids, only breath (the built-in Coach wears the mark).
const LIDS = {}

/**
 * The coach's portrait in the gold ring, with the AI badge, alive: it breathes, sways a little
 * and blinks now and then; while the coach thinks or speaks (`live`) it moves as if talking.
 * `size` is 'xs', 'sm', 'md', 'lg' or 'xl'.
 */
export function Avatar({ size = 'md', live = false, badge = true, coach = 'hercules' }) {
  // Telos: the built-in coaches (and the old "both") wear the Telos mark, not a portrait.
  // No gold ring and no "AI" badge on it: the chat's header and its note say it is an AI.
  if (!isOwn(coach)) return <span className={'hc-av hc-av-mark hc-av-' + size + (live ? ' live' : '')} aria-hidden="true">
    <span className="hc-face hc-face-mark"><CoachMark /></span>
  </span>
  const src = coachPortrait(coach)
  const lids = !isOwn(coach) && LIDS[coach]
  return <span className={'hc-av hc-av-' + size + (live ? ' live' : '')} aria-hidden="true">
    <span className="hc-face">
      <span className="hc-alive">
        {src ? <img src={src} alt="" draggable={false} /> : <span className="hc-av-letter">{coachName(coach).slice(0, 1).toUpperCase()}</span>}
        {src && lids && <svg className="hc-lids" viewBox="0 0 192 192">
          {lids.eyes.map(([cx, cy, rx, ry], i) => <g key={i} className="hc-lid">
            <ellipse cx={cx} cy={cy} rx={rx + 1} ry={ry + 1.2} fill={lids.skin} />
            <path d={`M${cx - rx} ${cy + ry * .15}Q${cx} ${cy + ry * 1.25} ${cx + rx} ${cy + ry * .1}`} fill="none" stroke="#14110c" strokeWidth="1.9" strokeLinecap="round" />
          </g>)}
        </svg>}
      </span>
      <span className="hc-sheen" />
    </span>
    {badge && <span className="hc-ai">AI</span>}
  </span>
}

/** A coach's answer as headings, paragraphs and lists (lib/rich-text.js): tables included. */
export function Rich({ text }) {
  const inline = s => inlineRuns(s).map((r, i) => (r.bold ? <strong key={i}>{r.text}</strong> : r.text))
  return richBlocks(text).map((b, i) => {
    if (b.type === 'h') return <p key={i} className="rich-h"><strong>{inline(b.text)}</strong></p>
    if (b.type === 'ul' || b.type === 'ol') {
      const items = b.items.map((l, j) => <li key={j}>{inline(l)}</li>)
      return b.type === 'ol' ? <ol key={i}>{items}</ol> : <ul key={i}>{items}</ul>
    }
    return <p key={i}>{b.lines.map((l, j) => <span key={j}>{j > 0 && <br />}{inline(l)}</span>)}</p>
  })
}

export const errorText = (e, name) => {
  const code = e?.data?.code
  // A coach of your own: what its provider said.
  if (code === 'own-key') return t('{0}: the provider refused the API key. Check it in the coach settings.', name)
  if (code === 'own-limit') return t('{0}: your provider says you are over its limit for now.', name)
  if (code === 'own-network') return t('{0}: the provider could not be reached. Check the address, and your connection.', name)
  if (code === 'own-failed') return t('{0} could not answer: {1}', name, String(e?.data?.message || '').slice(0, 160))
  if (code === 'hercules-limit') return t('That was your last message for today. {0} is back tomorrow.', name)
  if (code === 'hercules-busy') return t('{0} is resting: many people asked today. Try again later.', name)
  if (code === 'hercules-off') return t('{0} is not available on this server.', name)
  if (e?.code === 'timeout') return t('{0} took too long to answer. Try again.', name)
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return t('No connection. {0} needs the internet to answer.', name)
  return t('{0} could not answer. Try again.', name)
}

export const whenOf = ts => {
  const d = new Date(ts), now = new Date()
  try {
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(getLang(), { hour: '2-digit', minute: '2-digit' })
    return d.toLocaleDateString(getLang(), { day: 'numeric', month: 'short' })
  } catch { return d.toISOString().slice(0, 10) }
}

/** The list of conversations, in place of the messages. */
function Menu({ data, busy, open, start, remove }) {
  return <div className="hc-menu">
    <button className="hc-new" onClick={start} disabled={busy}>
      <Icon name="plusCircle" /><span>{t('New conversation')}</span>
    </button>
    <div className="hc-menu-h">{t('Conversations')}</div>
    {!data.chats.length && <div className="hc-menu-empty">{t('No conversations yet.')}</div>}
    {data.chats.map(c => <div key={c.id} className={'hc-conv' + (c.id === data.current ? ' on' : '')}>
      <button className="hc-conv-open" onClick={() => open(c.id)} disabled={busy}>
        <span className="hc-conv-t">{c.title || t('New conversation')}</span>
        <span className="hc-conv-d">{whenOf(c.ts)}</span>
      </button>
      <button className="iconbtn" onClick={() => remove(c.id)} disabled={busy} aria-label={t('Delete conversation')}><Icon name="trash" /></button>
    </div>)}
  </div>
}

/** A coach's message: its text, and the changes it proposes as cards (lib/coach-actions.js). */
export function Reply({ m, onApplied }) {
  const { text, actions } = splitActions(m.content)
  // Olympus: a demonstration is shown with the words; the rest are cards to apply. The ones the
  // coach asked for, or else the one the question asked about (`m.demo`, lib/exercise-ask.js demoFor;
  // a list when the question asked how to train for a sport: its drills).
  const shown = actions.filter(isShown).map(a => a.id)
  if (!shown.length && m.demo) shown.push(...[].concat(m.demo))
  return <>
    {text && <Rich text={text} />}
    {shown.length > 1
      ? <div className="ex-demos">{shown.map((id, i) => <ExerciseDemo key={id + ':' + i} id={id} />)}</div>
      : shown.map((id, i) => <ExerciseDemo key={id + ':' + i} id={id} />)}
    <CoachActions actions={actions.filter(a => !isShown(a))} applied={m.applied || []} onApplied={onApplied} />
  </>
}

/** What the coaches know you train for (lib/coach-profile.js), and the way to tell or change it. */
export function GoalsLine() {
  const S = useStore(st => st.S)
  const p = coachProfileOf(S)
  const parts = [...p.styles.map(id => t(TRAINING_STYLES.find(x => x.id === id).label)), ...(p.phase ? [t(PHASES.find(x => x.id === p.phase).label)] : [])]
  const said = parts.length || p.goals
  return <button className="hc-goals" onClick={coachGoalsSheet}>
    <Icon name="brain" />
    <span className="grow">{said
      ? <><b>{t('Training for')}:</b> {parts.join(' · ') || p.goals.slice(0, 60) + (p.goals.length > 60 ? '…' : '')}</>
      : t('Tell your coach what you train for: style, phase, goals, what is coming up.')}</span>
    <Icon name="chevronRight" />
  </button>
}

/** The coaches as pills, to talk to another one, and + to set up one of your own. */
// Who answers the next message: Hercules or Athena (the same conversation either way), or a
// coach of your own (its own conversations).
function Switch({ coach, ons, pick, own, onAdd, onGuide }) {
  // Telos: the Coach (lib/hercules.js theCoach), and any coaches of your own.
  const team = [theCoach(ons)].filter(id => ons[id])
  const ids = [...team, ...own.map(c => c.id)]
  return <div className="hc-switch" role="tablist" aria-label={t('Who answers')}>
    {ids.map(id => <button key={id} role="tab" aria-selected={id === coach} className={'hc-pill' + (id === coach ? ' on' : '') + (id === BOTH ? ' hc-both' : '')}
      onClick={() => id !== coach && pick(id)}>
      <Avatar size="xs" badge={false} coach={id} />{id === BOTH ? t('Both') : coachName(id)}
    </button>)}
    {/* Calliope, the guide: not a coach, but this is where people look for someone to ask. */}
    <button className="hc-pill hc-guide" onClick={onGuide} title={t('Your guide: how anything in the app works')}><CoachMark size={22} />{t('App guide')}</button>
    <button className="hc-pill hc-add" onClick={onAdd} aria-label={t('Add your own AI coach')} title={t('Add your own AI coach')}><Icon name="plus" /></button>
  </div>
}

/** The coaches of your own on this device, kept up to date when one is added or changed. */
export function useOwnCoaches() {
  const uid = useStore(s => s.user?.id)
  const [list, setList] = useState(() => loadOwnCoaches(uid))
  useEffect(() => {
    const sync = () => setList(loadOwnCoaches(uid))
    sync()
    window.addEventListener('olympus:own-coaches', sync)
    return () => window.removeEventListener('olympus:own-coaches', sync)
  }, [uid])
  return list
}

/**
 * One coach's conversations and the sending of a message, shared by the chat sheet and the full
 * screen (views/CoachAI.jsx). `ask`: open on a fresh conversation (a question offered by the
 * bubble). `chatId`: open on that conversation.
 */
// What a coach sometimes copies from the conversation: the mark of the other coach's answers.
const cleanReply = text => String(text || '').replace(/^\s*\[(Hercules|Athena) answered this one\]\s*/i, '')

export function useCoachChat({ coach, ask, chatId, onSent } = {}) {
  const user = useStore(s => s.user)
  const uid = user?.id
  const name = coachName(coach)
  // Hercules and Athena share the conversations (lib/hercules.js chatBucket): changing who
  // answers keeps the conversation on screen.
  const bucket = chatBucket(coach)
  const [data, setData] = useState(() => {
    const d = loadChats(uid, coach)
    if (ask) return { ...d, current: null }
    if (chatId && d.chats.some(c => c.id === chatId)) return { ...d, current: chatId }
    return d
  })
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  // The coach writing right now, when both answer in turn.
  const [writing, setWriting] = useState(null)
  const [err, setErr] = useState('')
  const own = isOwn(coach)
  const statusCoach = coach === BOTH ? null : coach
  const [status, setStatus] = useState(() => (statusCoach ? statusOf(uid, statusCoach) : null))
  const [, bump] = useState(0)
  const input = useRef(null)
  const latest = useRef(data)
  const commit = d => { latest.current = d; setData(d); saveChats(uid, d, bucket) }
  const list = data.chats.find(c => c.id === data.current)?.messages || []

  useEffect(() => {
    if (own) return
    setStatus(statusCoach ? statusOf(uid, statusCoach) : null)
    for (const id of coach === BOTH ? COACH_IDS : [coach]) {
      herculesStatus(id).then(st => { setCached(uid, id, st); if (id === statusCoach) setStatus(st); else bump(n => n + 1) }, () => {})
    }
  }, [uid, coach])

  // Your own coach has no daily limit: your provider decides.
  const leftOf = id => statusOf(uid, id)?.left ?? null
  const left = own ? null : coach === BOTH ? null : status ? status.left : null
  // `asked`: the language a spoken question was heard in (lib/voice.js listen), sent with it.
  const send = async (text, { asked = '' } = {}) => {
    const msg = String(text ?? draft).trim()
    if (!msg || busy) return
    const who = coach === BOTH ? COACH_IDS.filter(id => leftOf(id) !== 0) : [coach]
    if (!who.length || (coach !== BOTH && left === 0)) { setErr(errorText({ data: { code: 'hercules-limit' } }, name)); return }
    track('coach.ask')
    // The conversation as saved now: another view of the same coach (Chiron's voice and his
    // sheet, the chat sheet and the full screen) may have added to it since this one was read.
    const fresh = loadChats(uid, coach)
    latest.current = { ...fresh, current: latest.current.current }
    const base = latest.current.chats.find(x => x.id === latest.current.current)?.messages || list
    let msgs = [...base, { role: 'user', content: msg, ts: Date.now() }]
    const sent = putChat(latest.current, latest.current.current, msgs)
    commit(sent); setDraft(''); setErr(''); setBusy(true); setLastCoach(uid, coach)
    onSent?.()
    try {
      let demoShown = false
      for (const r of who) {
        setWriting(r)
        try {
          const res = own ? await askOwnCoach(ownCoach(uid, coach) || {}, msgs) : await askHercules(msgs, r, { chatId: sent.current, asked })
          // What is shown, and the shorter version voice mode says instead (lib/speech-text.js).
          const { text: content, speech } = splitSpeech(cleanReply(res.reply))
          const demo = demoFor(msg, content, useStore.getState().S.customEx || [], demoShown)
          demoShown = demoShown || !!demo || splitActions(content).actions.some(isShown)
          msgs = [...msgs, { role: 'assistant', content, ts: Date.now(), ...(speech ? { speech } : {}), ...(demo ? { demo } : {}), ...(own ? {} : { coach: r }), ...(res.model ? { model: String(res.model).slice(0, 40) } : {}) }]
          commit(putChat(latest.current, sent.current, msgs))
          if (!own) { const st = { ...(statusOf(uid, r) || {}), on: true, left: res.left, perDay: res.perDay }; setCached(uid, r, st); if (r === statusCoach) setStatus(st) }
        } catch (e) {
          setErr(errorText(e, coachName(r)))
          if (e?.data?.code === 'hercules-limit') { const st = { ...(statusOf(uid, r) || {}), left: 0 }; setCached(uid, r, st); if (r === statusCoach) setStatus(st) }
        }
      }
      // The memory every coach reads catches up with what was just said, when there is enough new.
      // Later, not now: it runs on the phone while the answer is being read aloud, and voice mode
      // starts the answer's voice right after this returns.
      setTimeout(() => { distillMemory(uid, useStore.getState().S).catch(() => {}) }, MEMORY_LATER_MS)
    } finally {
      setBusy(false)
      setWriting(null)
      input.current?.focus()
    }
    // The last answer, for a caller that speaks it (Chiron's voice mode); null when none came.
    const lastMsg = msgs[msgs.length - 1]
    return lastMsg?.role === 'assistant' ? lastMsg.content : null
  }
  const start = () => { commit({ ...latest.current, current: null }); setErr('') }
  const open = id => { commit({ ...latest.current, current: id }); setErr('') }
  const remove = id => commit(dropChat(latest.current, id))
  // A change the coach proposed was applied (components/CoachActions.jsx): kept on its message.
  const markApplied = (msgIndex, k) => {
    const cur = latest.current
    const msgs = cur.chats.find(c => c.id === cur.current)?.messages || []
    commit(putChat(cur, cur.current, msgs.map((m, i) => (i === msgIndex ? { ...m, applied: [...new Set([...(m.applied || []), k])] } : m))))
  }
  // Between sets the questions are about the workout in progress (lib/coach-profile.js gives the
  // coach its sets as they stand).
  const live = useStore(st => !!st.S.active && !st.S.active.backfill && !st.S.active.editingWorkoutId)
  const suggestions = [...(ask ? [ask] : []), ...suggestionsFor(coach === BOTH ? 'hercules' : coach, { live })].filter((x, i, a) => a.indexOf(x) === i).slice(0, 4)
  // Who wrote an answer: the coach kept on it, or the one this chat is with.
  const authorOf = m => m?.coach || (coach === BOTH ? 'hercules' : coach)
  const lefts = own ? null : Object.fromEntries((coach === BOTH ? COACH_IDS : [coach]).map(id => [id, leftOf(id)]))
  return { uid, name, data, list, draft, setDraft, busy, writing: writing || (coach === BOTH ? 'hercules' : coach), err, left, lefts, status, input, send, start, open, remove, suggestions, markApplied, authorOf }
}

// Dragging the small chat window up makes it the full screen (components/swipe-sheet.js).
// How long after an answer the shared memory is brought up to date (an assumption: past the
// answer's first spoken sentences).
const MEMORY_LATER_MS = 20000

const SWIPE_ZONES = { skip: 'textarea, input, .hc-switch, .hc-in', list: '.hc-list', handle: '.grab, .hc-h' }

function Chat({ close, ask, chatId, coach, ons, pick, own }) {
  const c = useCoachChat({ coach, ask, chatId })
  const { name, data, list, draft, setDraft, busy, err, left, input, send, remove, suggestions } = c
  const [menu, setMenu] = useState(false)
  const end = useRef(null)
  const start = () => { c.start(); setMenu(false) }
  const open = id => { c.open(id); setMenu(false) }
  useEffect(() => { if (!menu) end.current?.scrollIntoView?.({ block: 'end' }) }, [list.length, busy, err, menu, data.current])
  // The same conversation, full screen (views/CoachAI.jsx).
  const expand = () => { close(); setTimeout(() => { window.location.hash = '#/ai?c=' + coach + (data.current ? '&chat=' + data.current : '') }, 0) }
  const root = useRef(null)
  useSwipeUpToExpand(root, expand, SWIPE_ZONES)

  // Which model each coach answers with (api/hercules.js modelLabel): they are not the same one.
  const modelOf = id => statusOf(c.uid, id)?.model || ''
  const sub = coach === BOTH
    ? COACH_IDS.map(id => coachName(id) + (c.lefts?.[id] != null ? ' ' + c.lefts[id] : '')).join(' · ')
    // Telos: the green dot already says it is online; the line keeps the model and what is left.
    : [modelOf(coach), left == null ? '' : tn('{0} message left today', '{0} messages left today', left)].filter(Boolean).join(' · ')
  const addOwn = () => ownCoachSheet(null, saved => { if (saved) pick(saved.id) })
  const editOwn = () => ownCoachSheet(ownCoach(useStore.getState().user?.id, coach), saved => pick(saved ? saved.id : 'hercules'))

  return <div className="hc" data-coach={coach} ref={root}>
    <div className="hc-h">
      <Avatar size="md" live={busy} coach={coach} />
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="hc-name-row"><span className="hc-name">{name}</span><span className="hc-tag"><Icon name="sparkles" />{t('AI coach')}</span></div>
        <div className="hc-sub"><i className="hc-dot" />{isOwn(coach) ? t('Your own model') + ' · ' + (ownCoach(useStore.getState().user?.id, coach)?.model || '') : sub}</div>
      </div>
      {isOwn(coach) && <button className="iconbtn" onClick={editOwn} aria-label={t('Edit your coach')}><Icon name="gear" /></button>}
      <button className="iconbtn" onClick={coachGoalsSheet} aria-label={t('What you train for')} title={t('What you train for')}><Icon name="brain" /></button>
      <button className={'iconbtn' + (menu ? ' hc-on' : '')} onClick={() => setMenu(m => !m)} aria-label={t('Conversations')} aria-expanded={menu}><Icon name="list" /></button>
      <button className="iconbtn" onClick={expand} aria-label={t('Full screen')}><Icon name="expand" /></button>
      <button className="iconbtn" onClick={close} aria-label={t('Close')}><Icon name="xmark" /></button>
    </div>
    <Switch coach={coach} ons={ons} pick={pick} own={own} onAdd={addOwn} onGuide={() => { close(); calliopeSheet() }} />
    {menu
      ? <Menu data={data} busy={busy} open={open} start={start} remove={remove} />
      : <div className="hc-list" data-nodrag>
        {!list.length && <div className="hc-hi">
          <Avatar size="xl" coach={coach} />
          <div className="hc-role">{isOwn(coach) ? t('Your own AI coach') : t('Your coach: training, technique, nutrition and your plan.')}</div>
          <div className="hc-m him hc-hello">
            <strong>{isOwn(coach) ? t('Hi, I am {0}.', name) : t('Hi, I’m your coach.')}</strong>{' '}
            {t('Ask me anything about training, technique, nutrition or recovery. I know your workouts and your plan.')}
          </div>
          <div className="hc-sugg">
            {suggestions.map(s => <button key={s} className="chip nocap" onClick={() => send(s)}>{s}</button>)}
          </div>
          <GoalsLine />
        </div>}
        {list.map((m, i) => {
          if (m.role === 'user') return <div key={i} className="hc-m me">{m.content}</div>
          const by = c.authorOf(m)
          const prev = list[i - 1]
          // A new speaker shows the portrait, and the name when the two coaches share the chat.
          const same = prev?.role === 'assistant' && c.authorOf(prev) === by
          return <div key={i} className="hc-row">
            {same ? <span className="hc-av-gap" /> : <Avatar size="sm" badge={false} coach={by} />}
            <div className="hc-m him">
              {!same && m.coach && <div className="hc-by">{coachName(by)}{m.model && <span>{m.model}</span>}</div>}
              <Reply m={m} onApplied={k => c.markApplied(i, k)} />
            </div>
          </div>
        })}
        {busy && <div className="hc-row">
          <Avatar size="sm" badge={false} live coach={c.writing} />
          <div className="hc-m him hc-typing" aria-label={t('{0} is writing…', coachName(c.writing))}><i /><i /><i /></div>
        </div>}
        {err && <div className="hc-err" role="alert">{err}</div>}
        <div ref={end} />
      </div>}
    {!menu && <form className="hc-in" onSubmit={e => { e.preventDefault(); send() }}>
      <textarea ref={input} rows={1} maxLength={2000} value={draft} placeholder={t('Ask {0}…', name)}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }} />
      <MicButton disabled={busy} onText={setDraft} onFinal={setDraft} />
      {/* Olympus: voice mode, a spoken conversation, in the full-screen coach (views/CoachAI.jsx). */}
      {!draft.trim() && canSpeak() && <VoiceModeButton disabled={busy} onStart={() => { try { localStorage.setItem('olympus_voice_mode', '1') } catch { /* a convenience */ } expand() }} />}
      <button type="submit" className="hc-send" disabled={busy || !draft.trim()} aria-label={t('Send')}><Icon name="arrowUp" /></button>
    </form>}
    <div className="hc-note">{t('{0} is an AI and can be wrong. For pain or health problems, see a doctor.', name)}</div>
  </div>
}

/** The chat sheet: one coach at a time, and the pills to change. */
function CoachSheet({ close, ask, chat, first, ons: initial }) {
  const user = useStore(s => s.user)
  const [coach, setCoach] = useState(first)
  const [ons, setOns] = useState(initial)
  // The other coach may not have been asked about yet.
  useEffect(() => {
    let gone = false
    for (const id of COACH_IDS) if (!(id in ons)) herculesStatus(id).then(s => { setCached(user?.id, id, s); if (!gone) setOns(o => ({ ...o, [id]: !!s.on })) }, () => {})
    return () => { gone = true }
  }, [])
  const own = useOwnCoaches()
  const pick = id => { setCoach(id); setLastCoach(user?.id, id) }
  // `ask` is a question for the coach it was offered by, and only for the first conversation.
  // Hercules, Athena and Both share one conversation, so changing between them keeps it open.
  return <Chat key={chatBucket(coach)} close={close} ask={coach === first ? ask : undefined} chatId={coach === first ? chat : undefined} coach={coach} ons={ons} pick={pick} own={own} />
}

/** Opens the chat on `coach` (the one talked to last by default), on conversation `chat` if given. */
export const herculesSheet = ({ ask, coach, chat } = {}) => {
  const uid = useStore.getState().user?.id
  const ons = Object.fromEntries(COACH_IDS.map(id => [id, statusOf(uid, id)?.on]).filter(([, v]) => v !== undefined && v !== null))
  // Telos: one Coach — an Athena or "both" asked for (an older link, a remembered choice) is the Coach.
  const want = COACH_IDS.includes(coach) || coach === BOTH ? coach : (lastCoach(uid) || 'hercules')
  const first = COACH_IDS.includes(want) || want === BOTH ? theCoach(ons) : want
  return useUI.getState().openSheet(close => <CoachSheet close={close} ask={ask} chat={chat} first={first} ons={ons} />)
}
