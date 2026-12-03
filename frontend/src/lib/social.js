// Olympus social layer, client side: the calls to /api/social/* (api/social.js on the server)
// and the one piece of logic worth a unit test, turning a logged workout into the bounded
// summary a post carries (workoutPostSummary).
//
// Everything here needs a profile on a server: a guest, or a phone kept local, has nobody to
// post as. socialReady() is the single check the screens use before calling anything.
import { track } from './telemetry.js'
import { api, apiBlob } from './api.js'
import { sessionSections, workoutVolume, workoutDuration, workoutDay, doneUnits, setLabel } from './history.js'
import { isWarmupRow } from './workout-model.js'

/** Whether this device can use the feed: signed in to (or paired with) a server profile. */
export const socialReady = user => !!(user && user.id)

const q = params => {
  const s = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') s.set(k, String(v))
  const out = s.toString()
  return out ? '?' + out : ''
}
const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body || {}) })

/**
 * Whether a profile runs the server: the founder, or an administrator the founder appointed
 * (`staff`, set by the server). Both get the golden name and the owner's dashboard, where they
 * may ban; the server checks the same rule on every request (core.js runsServer).
 */
export const runsServer = user => !!(user?.founder || user?.staff)

export const searchUsers = text => api('/api/social/search' + q({ q: text })).then(r => r.users || [])
export const fetchProfile = (id, before) => api('/api/social/profile' + q({ id, before }))

/**
 * People to follow, as the Home page's Suggested tab lists them: nobody already followed (or
 * asked to follow), nobody blocked, and the founder first, then the people your friends follow,
 * then the most followed. The server says (api/social.js suggested); a server from before that
 * route gets the same order from its people list.
 */
export function rankSuggestions(users) {
  return (Array.isArray(users) ? users : [])
    .filter(u => u && !u.me && !u.isFollowing && !u.requested && !u.blockedByMe)
    .sort((a, b) => (b.founder ? 1 : 0) - (a.founder ? 1 : 0) || (b.mutual || 0) - (a.mutual || 0)
      || (b.followers || 0) - (a.followers || 0) || String(a.name || '').localeCompare(String(b.name || '')))
}
export const fetchSuggested = () => api('/api/social/suggested').then(
  r => rankSuggestions(r.users),
  e => { if (e?.status === 404) return searchUsers('').then(rankSuggestions); throw e })
export const saveBio = bio => post('/api/social/profile', { bio }).then(r => r.user)
/** Bio, `private`, `pushSocial` and `avatar` (a photo id, or null), any of them; answers your profile as it now is. */
export const saveProfile = change => post('/api/social/profile', change).then(r => r.user)
export const fetchPost = id => api('/api/social/post' + q({ id })).then(r => r.post)
export const removeFollower = id => post('/api/social/followers/remove', { id }).then(r => r.user)
export const fetchRequests = () => api('/api/social/requests').then(r => r.users || [])
export const answerRequest = (id, accept) => post('/api/social/requests/answer', { id, accept }).then(r => r.users || [])
export const setBlock = (id, block) => post('/api/social/block', { id, block }).then(r => r.user)
export const fetchBlocked = () => api('/api/social/blocked').then(r => r.users || [])
// Muting: their posts leave your feed and Discover; they are not told (api/social.js mute).
export const setMute = (id, mute) => post('/api/social/mute', { id, mute }).then(r => r.user)
export const fetchMuted = () => api('/api/social/muted').then(r => r.users || [])
export const fetchNotifications = () => api('/api/social/notifications')

// Messages between two profiles (api/chat.js). A server from before them answers 404, which reads
// as "no messages": the screens say so instead of failing.
export const fetchChats = () => api('/api/chat')
export const fetchChatUnread = () => api('/api/chat/unread').then(r => r?.unread | 0, () => 0)
export const fetchThread = (id, before) => api('/api/chat/thread?id=' + encodeURIComponent(id) + (before ? '&before=' + before : ''))
// `attachment`: { kind: 'image' | 'video' | 'audio' | 'file', data (a data URL or base64), name?, secs?, once? }.
export const sendMessage = (id, text, attachment = null) => api('/api/chat/send', { method: 'POST', body: JSON.stringify({ id, text, ...(attachment ? { attachment } : {}) }), ...(attachment ? { timeout: 60000 } : {}) })
// A message's photo, video, voice message or file (only the two people can fetch it): 3.5 MB at most.
// A view-once one is given one time only (api/chat.js openOnce).
export const chatMedia = (id, message) => apiBlob('/api/chat/media?id=' + encodeURIComponent(id) + '&m=' + message, { expectSize: 3.6 * 1024 * 1024 })
export const markChatRead = id => api('/api/chat/read', { method: 'POST', body: JSON.stringify({ id }) })
export const deleteMessage = (id, message) => api('/api/chat/delete', { method: 'POST', body: JSON.stringify({ id, message }) })
/** Changes the words of message `message` sent to profile `id`; answers { message }. */
export const editMessage = (id, message, text) => api('/api/chat/edit', { method: 'POST', body: JSON.stringify({ id, message, text }) })
// How long after sending a message its words may still be changed (the server checks it too:
// api/chat.js CHAT.editHours).
export const CHAT_EDIT_MS = 5 * 3600 * 1000
export const canEditMessage = (m, now = Date.now()) => !!m?.mine && !m.pending && typeof m.id === 'number' && now - m.at <= CHAT_EDIT_MS

/** Why a message could not be sent or a conversation opened, in words. */
export function chatErrorText(e, t) {
  const code = e?.data?.code || e?.code
  if (code === 'chat-limit') return t('You are sending messages too fast. Wait a little.')
  if (code === 'too-long') return t('That message is too long.')
  if (code === 'file-too-large') return t('That file is too large to send.')
  if (code === 'bad-type') return t('That file cannot be sent as a photo, video or voice message.')
  if (code === 'no-files') return t('This server cannot keep files yet.')
  if (code === 'blocked') return t('You blocked this person. Unblock them to write.')
  if (code === 'no-profile') return t('This person cannot be reached.')
  if (code === 'once-opened') return t('It was already opened.')
  if (code === 'once-sender') return t('Only the person you sent it to can open it.')
  if (code === 'no-file') return t('It is no longer there.')
  if (code === 'edit-expired') return t('A message can be edited for 5 hours after it is sent.')
  if (e?.status === 404) return t('Messages are not available on this server yet.')
  return socialErrorText(e, t)
}
export const markNotificationsRead = () => post('/api/social/notifications/read')
/** A photo as a data URL (what preparePhoto makes); answers its id, to put in a post. */
export const uploadPhoto = data => post('/api/social/photos', { data }).then(r => r.id)
// The server sends 2 MB at most; a little over that is refused before it is read.
export const photoBlob = id => apiBlob('/api/social/photo' + q({ id }), { expectSize: 2 * 1024 * 1024 })

// A post's video, fetched on demand (a feed does not download every clip): the server sends 3 MB
// at most. The blob is given its type from the file's first bytes, so a <video> knows what it is.
export async function videoBlob(id) {
  const b = await apiBlob('/api/social/photo' + q({ id }), { expectSize: 3 * 1024 * 1024 })
  const head = new Uint8Array(await b.slice(0, 12).arrayBuffer())
  const mp4 = String.fromCharCode(...head.slice(4, 8)) === 'ftyp'
  return b.slice(0, b.size, mp4 ? 'video/mp4' : 'video/webm')
}

// Profile pictures repeat down a feed, so each is fetched once and its object URL kept for the
// session. A new picture has a new id, so nothing here goes stale; a failed load is forgotten so
// the next screen tries again.
const avatarUrls = new Map()
export function avatarUrl(id) {
  if (!avatarUrls.has(id)) {
    avatarUrls.set(id, photoBlob(id).then(b => URL.createObjectURL(b), e => { avatarUrls.delete(id); throw e }))
  }
  return avatarUrls.get(id)
}
export const fetchConnections = (id, kind) => api('/api/social/connections' + q({ id, kind })).then(r => r.users || [])
export const setFollow = (id, follow) => post('/api/social/follow', { id, follow }).then(r => { if (follow) track('follow'); return r.user })
export const fetchFeed = before => api('/api/social/feed' + q({ before }))
export const fetchDiscover = before => api('/api/social/discover' + q({ before }))
// `song`: { id, title } of a clip uploaded with lib/song.js; null on an edit takes it off, left
// out it stays as it is.
export const createPost = ({ text, workout, photos, wid, song, video }) => post('/api/social/posts', { text, workout, photos: photos && photos.length ? photos : undefined, wid, song: song || undefined, video: video || undefined }).then(r => r.post)
// `video`: { id, secs } to set it, null to take it off, left out to keep it.
// `wid`: links a post that has no workout id yet to the logged workout it publishes (lib/post-link.js).
export const editPost = ({ id, text, photos, workout, song, video, wid }) => post('/api/social/posts/edit', { id, text, photos, workout, song, video, wid }).then(r => r.post)
export const deletePost = id => post('/api/social/posts/delete', { id })
export const setLike = (id, like, kind = 'heart') => post('/api/social/posts/like', { id, like, kind }).then(r => { if (like) track('post.like'); return r.post })
export const addComment = (id, text) => post('/api/social/posts/comment', { id, text }).then(r => { track('post.comment'); return r.post })
export const deleteComment = (id, commentId) => post('/api/social/posts/comment/delete', { id, commentId }).then(r => r.post)

// How heavy or long a logged set was, to pick the one a post shows as the exercise's best:
// load first, then reps, then time on a timed or cardio set. A per-side set counts its
// stronger side, which is what the lifter would quote.
function setScore(s) {
  const sides = s && s.sides ? [s.sides.L, s.sides.R].filter(Boolean) : [s]
  return Math.max(...sides.map(x => (Number(x?.w) || 0) * 1e6 + (Number(x?.r) || 0) * 1e3
    + (Number(x?.min) || 0) * 60 + (Number(x?.sec) || 0) + (Number(x?.speed) || 0)))
}

/**
 * The summary a post carries for a logged workout `w`: its name, day, duration, volume, the
 * number of work sets, new records, and per exercise how many work sets were done with the best
 * of them as the history would print it. Warm-ups are left out of the counts, as they are of
 * the volume and the records everywhere else. Exercises with no completed work set are left out
 * altogether. `nameOf(entry)` is the exercise's display name; `unit` the profile's.
 *
 * Bounded to what the server keeps (api/social.js cleanWorkout): never the sets themselves.
 */
export function workoutPostSummary(w, { unit = 'kg', nameOf = e => e.n || e.id, speedUnit } = {}) {
  const entries = (w && w.entries) || []
  const order = sessionSections(entries).flatMap(section => section.units).flat()
  const seen = new Set()
  const indices = [...order, ...entries.map((_, i) => i)].filter(i => !seen.has(i) && seen.add(i) && entries[i])
  let total = 0
  const exercises = []
  for (const i of indices) {
    const e = entries[i]
    const work = (e.sets || []).filter(s => !isWarmupRow(s) && doneUnits(s) > 0)
    const n = work.reduce((m, s) => m + doneUnits(s), 0)
    if (!n) continue
    total += n
    const best = work.reduce((a, b) => (setScore(b) > setScore(a) ? b : a))
    exercises.push({ n: String(nameOf(e) || e.id || '').slice(0, 80), sets: n, best: String(setLabel(e.id, best, e.target, speedUnit)).slice(0, 40) })
  }
  return {
    name: String(w?.name || '').slice(0, 80),
    d: workoutDay(w),
    durMs: workoutDuration(w),
    vol: Math.round((w?.vol ?? workoutVolume(w)) * 10) / 10 || 0,
    unit: unit === 'lb' ? 'lb' : 'kg',
    sets: total,
    prs: Array.isArray(w?.prs) ? w.prs.length : 0,
    exercises: exercises.slice(0, 20),
  }
}

/**
 * The size a photo is scaled to before upload: the longer side at most `max` pixels, the
 * proportions kept, never enlarged. Whole pixels, at least one.
 */
export function fitWithin(w, h, max = 1600) {
  const W = Math.max(1, Math.round(Number(w) || 0)), H = Math.max(1, Math.round(Number(h) || 0))
  const k = Math.min(1, max / Math.max(W, H))
  return { w: Math.max(1, Math.round(W * k)), h: Math.max(1, Math.round(H * k)) }
}

/** What the follow button says for a profile: Following, Requested (private, waiting) or Follow. */
export const followLabel = (user, t) => (user?.isFollowing ? t('Following') : user?.requested ? t('Requested') : t('Follow'))

/** One notification as a sentence, with the name of who did it. */
export function notificationLine(n, t) {
  const who = n?.from?.name || '?'
  switch (n?.kind) {
    case 'like': return t('{0} liked your post', who)
    case 'comment': return n.text ? t('{0} commented: {1}', who, n.text) : t('{0} commented on your post', who)
    case 'follow': return t('{0} started following you', who)
    case 'request': return t('{0} wants to follow you', who)
    case 'accepted': return t('{0} accepted your follow request', who)
    default: return who
  }
}

/** Two letters for an avatar: first and last word of the name, or the first two letters. */
export function initialsOf(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (!words.length) return '?'
  const pick = words.length > 1 ? words[0][0] + words[words.length - 1][0] : words[0].slice(0, 2)
  return pick.toUpperCase()
}

/** A stable hue for an avatar, from the profile id: the same person keeps the same colour. */
export function hueOf(id) {
  let h = 0
  for (const ch of String(id || '')) h = (h * 31 + ch.codePointAt(0)) % 360
  return h
}

/** A failure from these calls as a sentence for a toast. */
export function socialErrorText(e, t) {
  if (e && e.code === 'not-paired') return t('Connect to the internet to use the feed.')
  if (e && e.status === 401) return t('Sign in again to use the feed.')
  if (e && e.status === 429) return t('Slow down a little: too many posts in the last hour.')
  if (e && e.code === 'photo-too-large') return t('That photo is too large.')
  if (e && e.code === 'photo-type') return t('Only JPEG and PNG photos can be posted.')
  if (e && e.code === 'blocked') return t('Unblock this profile first.')
  if (e && e.code === 'private') return t('This profile is private.')
  if (e && e.status === 404) return t('That post or profile no longer exists.')
  if (e && e.status == null) return t('The server could not be reached.')
  return (e && e.message) || t('Something went wrong.')
}
