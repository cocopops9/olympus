// Olympus: talking to the coaches, Hercules and Athena (api/hercules.js), Chiron in the workout,
// and the conversations kept on this device. Each coach has her or his own messages for the day.
//
// Conversations are not part of the training document: they stay on the device, per profile, in
// the one memory every coach shares (lib/coach-memory.js), up to MAX_CHATS per coach with the last
// MAX_KEPT messages each, so they are there when the chat is opened again. Each coach lists its
// own; every coach reads a digest of all of them with the training summary.
import { questionLang } from './text-lang.js'
import { api } from './api.js'
import { getLang } from './i18n.js'
import { useStore } from '../store/useStore.js'
import { herculesContext } from './hercules-context.js'
import { chatsOf, putChatsOf, memoryContext, TEAM } from './coach-memory.js'

const TITLE_LEN = 48
const COACH_NAMES = { hercules: 'Hercules', athena: 'Athena' }
const ANSWER_MS = 75000   // the model, and its fallback when the first is busy

export const COACH_IDS = ['hercules', 'athena']
// Hercules and Athena talk in the same conversations: the chat picks who answers the next
// message, one of them or both in turn (BOTH), and each answer keeps the coach who gave it.
export { TEAM }
export const BOTH = 'both'
/**
 * Telos: the one Coach (docs/dev/TELOS.md) — the hercules model, or the athena one when it is the
 * only one on (`ons`: { id: on }). An Athena or "both" chosen before the merge is the Coach.
 */
export const theCoach = (ons = {}) => (ons.hercules === false && ons.athena ? 'athena' : 'hercules')
/** The list a coach's conversations are kept in: the shared one for Hercules and Athena. */
export const chatBucket = coach => (COACH_IDS.includes(coach) || coach === BOTH || coach === TEAM ? TEAM : coachOf(coach))
// Chiron only coaches during a workout (components/Chiron.jsx): not one of the chat's coaches.
export const WORKOUT_COACH = 'chiron'
const CHIRON_CONTEXT = 36000
// Hercules, Athena, Chiron, or a coach of your own (lib/own-coach.js, ids own_...).
const coachOf = id => (COACH_IDS.includes(id) || id === WORKOUT_COACH || /^own_[a-z0-9]+$/.test(String(id)) ? id : 'hercules')
const lastKeyOf = uid => 'olympus_coach_last_' + (uid || 'local')

/** The coach this profile talked to last (the one on the button), or null. */
export function lastCoach(uid) {
  // Telos: Athena and "both" are the one Coach now (docs/dev/TELOS.md)
  try { const v = localStorage.getItem(lastKeyOf(uid)); return v === BOTH || v === 'athena' ? 'hercules' : v && v !== WORKOUT_COACH && coachOf(v) === v ? v : null } catch { return null }
}
export function setLastCoach(uid, coach) {
  if (coach === WORKOUT_COACH) return
  try { localStorage.setItem(lastKeyOf(uid), coachOf(coach)) } catch { /* the button shows Hercules again */ }
}

/** The title of a conversation: its first question, cut short. */
export function chatTitle(messages) {
  const first = messages.find(m => m.role === 'user')
  const text = String(first?.content || '').replace(/\s+/g, ' ').trim()
  return text.length > TITLE_LEN ? text.slice(0, TITLE_LEN - 1).trimEnd() + '\u2026' : text
}

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7)

/** All the conversations of profile `uid` with `coach`: { current, chats }. */
export const loadChats = (uid, coach = 'hercules') => chatsOf(uid, chatBucket(coach))

export const saveChats = (uid, data, coach = 'hercules') => putChatsOf(uid, chatBucket(coach), data)

/** `data` with the conversation `id` holding `messages` (a new one when `id` is null). */
export function putChat(data, id, messages) {
  const cid = id || newId()
  const rest = data.chats.filter(c => c.id !== cid)
  const chat = { id: cid, ts: Date.now(), messages, title: chatTitle(messages) }
  return { current: cid, chats: [chat, ...rest] }
}

/** `data` without the conversation `id`. */
export function dropChat(data, id) {
  const chats = data.chats.filter(c => c.id !== id)
  return { current: data.current === id ? null : data.current, chats }
}

/** { on, perDay, left } for `coach` */
export const herculesStatus = (coach = 'hercules') => api('/api/' + coachOf(coach))

/** Sends the conversation (ending with the new message) to `coach`; resolves with { reply, left, perDay }. */
export function askHercules(list, coach = 'hercules', opts = {}) {
  const chiron = coachOf(coach) === WORKOUT_COACH
  const uid = useStore.getState().user?.id
  const S = useStore.getState().S
  // In a conversation both coaches answer in, an answer by the other one is not this coach's own
  // turn: it goes as a message of the conversation, marked with who gave it, so this coach can
  // build on it or disagree. (With Both, Athena is asked right after Hercules's answer, and a
  // conversation sent to a model has to end on a message to answer.)
  const asked = coachOf(coach)
  const other = m => m.role === 'assistant' && m.coach && m.coach !== asked && COACH_NAMES[m.coach]
  const messages = list.map(m => (other(m) ? { role: 'user', content: `[${COACH_NAMES[m.coach]} answered this one] ${m.content}` } : { role: m.role, content: m.content }))
  return api('/api/' + coachOf(coach), {
    method: 'POST',
    timeout: ANSWER_MS,
    // The memory every coach shares rides with the summary; the conversation in hand is sent as
    // messages already.
    // asked: the language of the question (the recogniser's for a spoken one, else read from the
    // words), which the answer is written in (api/hercules.js answerIn); '' when unclear.
    body: JSON.stringify({ messages, lang: getLang(), asked: opts.asked || questionLang(list[list.length - 1]?.content || ''), context: herculesContext(S, undefined, chiron
      // Chiron has fewer messages and four times the room for each (api/hercules.js CHIRON_DEFAULTS).
      ? { memory: memoryContext(uid, S, { skipChat: opts.chatId, big: true }), max: CHIRON_CONTEXT }
      : { memory: memoryContext(uid, S, { skipChat: opts.chatId }) }) }),
  })
}
