// Olympus: a structural balance made for the person (views/StructuralBalance.jsx, "For you").
//
// What the AI does, and what it does not. It reads what the coaches know about the person (their
// training profile, both memories, their recent words to the coaches, the lifts they train most)
// and writes a short description of how and what for they train, which the person corrects
// (api/hercules.js handleBalance, "describe"). From that description, as they left it, it picks
// which groups of lifts below fit their training and which lifts of each to keep, with one line
// per lift on why it matters for them ("build"). It never sets a number: every role here is a role
// of a published table in lib/structuralBalanceTemplates.js, copied with its target, its anchor
// and its exercises, so a personal balance is a selection of cited ratios, not new ones.
//
// The groups. A load-ratio role only means something next to the anchor of its own table, so the
// unit of choice is a table's anchor with the lifts measured against it (or, for ATG, a set of
// body-weight lifts). Poliquin's lower body and Thibaudeau's powerlifting table both measure the
// deadlift against the squat with different targets (125 % and 120 %), so they exclude each
// other: one deadlift target on the screen, not two.
//
// Without the AI (a guest, no server, or its allowance spent) the same dialog opens with a
// description written from the profile, and the groups come from RULES, keyed by the training
// styles of the profile (lib/coach-profile.js). RULES is a judgement, labelled as one: which
// tables fit which kind of training, from what each table is for (its `about`).

import { TEMPLATES, EVALUATION_MODES } from './structuralBalanceTemplates.js'
import { TRAINING_STYLES, PHASES, coachProfileOf, profileLines } from './coach-profile.js'
import { loadNotes, memoryLines, dataNotes } from './coach-memory.js'
import { EXIDX } from './exercises.js'
import { t, exerciseNameFor } from './i18n.js'

export const PERSONAL_ID = 'personal'
const SEP = '__'
export const MAX_GROUPS = 3
export const TEXT_MAX = 1500

/** The groups the AI chooses from: a table, the roles of it in the group, what it is for. */
export const GROUPS = [
  {
    id: 'poliquinUpper', template: 'poliquin', roles: ['narrowBench', 'inclineBench', 'dips', 'supinePullups', 'barbellCurl'],
    about: 'Upper body pressing and pulling strength, measured against the close-grip bench press (Poliquin).',
  },
  {
    id: 'poliquinLower', template: 'poliquin', roles: ['highBarSquat', 'frontSquat', 'deadlift', 'powerClean'], excludes: ['powerlifting'],
    about: 'Leg and hip strength for general strength and muscle, measured against the high-bar back squat (Poliquin).',
  },
  {
    id: 'powerlifting', template: 'thibaudeauPowerlifting', roles: ['squat', 'bench', 'deadlift', 'militaryPress'], excludes: ['poliquinLower'],
    about: 'The powerlifts and the overhead press, measured against the squat (Thibaudeau, powerlifting).',
  },
  {
    id: 'atgLegs', template: 'atg', roles: ['romanianDeadlift', 'goodMorning', 'stepUp', 'nordicCurl'],
    about: 'Resilient knees, hamstrings and lower back: loads relative to body weight and a rep target (ATG).',
  },
  {
    id: 'atgUpper', template: 'atg', roles: ['pullups', 'atgDips', 'inclineDbPress', 'dbShoulderPress'],
    about: 'Resilient shoulders and bodyweight pulling and pushing: rep targets and loads relative to body weight (ATG).',
  },
]
const GROUP = Object.fromEntries(GROUPS.map(g => [g.id, g]))
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k)

export const personalRoleId = (groupId, roleId) => groupId + SEP + roleId
const sourceRole = (g, roleId) => TEMPLATES[g.template].roles.find(r => r.id === roleId)
const isAnchor = role => role.evaluationMode === EVALUATION_MODES.LOAD_RATIO && !role.anchorRoleId

/** The groups as the server and the model get them: ids, English labels, anchors, exclusions. */
export function catalogue() {
  return GROUPS.map(g => ({
    id: g.id,
    about: g.about,
    ...(g.excludes ? { excludes: g.excludes } : {}),
    roles: g.roles.map(id => { const r = sourceRole(g, id); return { id: personalRoleId(g.id, id), label: r.label, ...(isAnchor(r) ? { anchor: true } : {}) } }),
  }))
}

const clipLine = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/**
 * A plan as stored (S.balancePersonal) or answered, checked against GROUPS: { text, summary,
 * groups: [{ id, roles }], reasons, by, ts }, or null when no group is left. Unknown groups and
 * roles go, a group's anchor comes back with any lift of it, a group excluded by one before it
 * goes, and at most MAX_GROUPS stay.
 */
export function cleanPlan(v) {
  if (!v || typeof v !== 'object' || !Array.isArray(v.groups)) return null
  const groups = []
  for (const x of v.groups) {
    const g = typeof x?.id === 'string' && own(GROUP, x.id) ? GROUP[x.id] : null
    if (!g || groups.length >= MAX_GROUPS) continue
    if (groups.some(y => y.id === g.id || (g.excludes || []).includes(y.id) || (GROUP[y.id].excludes || []).includes(g.id))) continue
    const asked = new Set((Array.isArray(x.roles) ? x.roles : []).map(String))
    const kept = g.roles.filter(id => !isAnchor(sourceRole(g, id)) && (asked.has(personalRoleId(g.id, id)) || asked.has(id)))
    if (!kept.length) continue
    const anchors = g.roles.filter(id => isAnchor(sourceRole(g, id)))
    groups.push({ id: g.id, roles: g.roles.filter(id => anchors.includes(id) || kept.includes(id)).map(id => personalRoleId(g.id, id)) })
  }
  if (!groups.length) return null
  const known = new Set(groups.flatMap(g => g.roles))
  const reasons = {}
  if (v.reasons && typeof v.reasons === 'object' && !Array.isArray(v.reasons)) {
    for (const [k, r] of Object.entries(v.reasons)) { const why = clipLine(r, 160); if (known.has(k) && why) reasons[k] = why }
  }
  return {
    text: clipLine(v.text, TEXT_MAX) ? String(v.text).trim().slice(0, TEXT_MAX) : '',
    summary: clipLine(v.summary, 300),
    groups,
    reasons,
    by: v.by === 'rule' ? 'rule' : 'ai',
    ts: Number(v.ts) || 0,
  }
}

/**
 * The plan as a template computeBalance reads (lib/structuralBalance.js): every role a copy of its
 * table's, under the group's id, with its anchor renamed alike, its `source` table and the AI's
 * reason. null without a plan.
 */
export function personalTemplate(plan) {
  const p = cleanPlan(plan)
  if (!p) return null
  const roles = []
  for (const g of p.groups) {
    const def = GROUP[g.id]
    for (const rid of g.roles) {
      const src = sourceRole(def, rid.slice(def.id.length + SEP.length))
      roles.push({
        ...src,
        id: rid,
        ...(src.anchorRoleId ? { anchorRoleId: personalRoleId(def.id, src.anchorRoleId) } : {}),
        group: def.id,
        source: TEMPLATES[def.template].label,
        ...(p.reasons[rid] ? { reason: p.reasons[rid] } : {}),
      })
    }
  }
  return { id: PERSONAL_ID, label: 'For you', personal: true, summary: p.summary, by: p.by, roles }
}

// Which groups fit which kind of training, most relevant first (a judgement from each table's
// stated purpose, not a measured rule), with the lifts left out where they do not fit it.
export const RULES = {
  powerlifting: [['powerlifting'], ['atgLegs', ['romanianDeadlift', 'goodMorning', 'nordicCurl']]],
  strength: [['poliquinUpper'], ['poliquinLower']],
  bodybuilding: [['poliquinUpper'], ['poliquinLower', ['frontSquat', 'deadlift']], ['atgLegs', ['romanianDeadlift', 'stepUp']]],
  functional: [['poliquinLower'], ['atgLegs'], ['atgUpper', ['pullups', 'atgDips']]],
  sport: [['poliquinLower'], ['atgLegs'], ['atgUpper', ['pullups', 'atgDips', 'dbShoulderPress']]],
  calisthenics: [['atgUpper'], ['atgLegs', ['nordicCurl', 'stepUp']]],
  endurance: [['atgLegs'], ['atgUpper']],
  health: [['atgLegs'], ['atgUpper']],
}
const DEFAULT_RULE = RULES.strength

/** The plan RULES give for the profile's training styles, in the order they were chosen. */
export function rulePlan(S, text = '', now = Date.now()) {
  const styles = coachProfileOf(S).styles
  const picks = styles.length ? styles.flatMap(s => RULES[s] || []) : DEFAULT_RULE
  const groups = picks.map(([id, only]) => ({ id, roles: GROUP[id].roles.filter(r => !only || only.includes(r) || isAnchor(sourceRole(GROUP[id], r))).map(r => personalRoleId(id, r)) }))
  return cleanPlan({ text, summary: '', groups, reasons: {}, by: 'rule', ts: now })
}

const WEEK = 7 * 86400000
/** The exercises trained in the most sessions of the last `weeks` weeks, most first: [{ id, n }]. */
export function mostTrained(S, { now = Date.now(), weeks = 12, max = 8 } = {}) {
  const count = new Map()
  for (const w of S?.workouts || []) {
    const when = Number(w?.end) || Number(w?.start) || Date.parse(w?.d || '')
    if (!(when >= now - weeks * WEEK)) continue
    const seen = new Set()
    for (const e of w.entries || []) if (e?.id && !seen.has(e.id) && (e.sets || []).some(s => s?.done)) { seen.add(e.id); count.set(e.id, (count.get(e.id) || 0) + 1) }
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([id, n]) => ({ id, n }))
}
const nameOf = id => (EXIDX[id] ? exerciseNameFor(EXIDX[id]) : String(id))

/**
 * What the AI reads to describe the person's training (the "describe" step), in English lines:
 * their profile, their memory (the notes they can see and edit), what the numbers say, the lifts
 * they train most and their recent words to the coaches. Not the app's hidden notes
 * (coach-memory.js loadHidden): those are never to be shown, and the description is.
 */
export function describeContext(uid, S, now = Date.now()) {
  const out = [...profileLines(S)]
  const notes = loadNotes(uid)
  if (notes.length) out.push('THEIR MEMORY (what they told their coaches about themselves):', ...notes.map(n => '- ' + n.text))
  const data = dataNotes(S, now)
  if (data.length) out.push('WHAT THEIR DATA SAYS:', ...data.map(d => '- ' + d))
  const lifts = mostTrained(S, { now })
  if (lifts.length) out.push('MOST TRAINED IN THE LAST 12 WEEKS (sessions): ' + lifts.map(l => `${nameOf(l.id)} (${l.n})`).join(', ') + '.')
  out.push(...memoryLines(uid, { now, days: 120, max: 30, each: 300, budget: 5000 }))
  if (S?.body === 'female' || S?.body === 'male') out.push(`Sex: ${S.body}.`)
  return out.join('\n')
}

/** The description written without the AI, from the profile and their memory, in the app's language. */
export function localDescription(uid, S, now = Date.now()) {
  const p = coachProfileOf(S)
  const parts = []
  if (p.styles.length) parts.push(t('How you train') + ': ' + p.styles.map(id => t(TRAINING_STYLES.find(s => s.id === id).label)).join(', ') + '.')
  if (p.phase) parts.push(t('Your phase') + ': ' + t(PHASES.find(x => x.id === p.phase).label) + '.')
  if (p.goals) parts.push(p.goals)
  const notes = loadNotes(uid).map(n => n.text)
  if (notes.length) parts.push(notes.slice(-8).join(' '))
  const lifts = mostTrained(S, { now, max: 6 })
  if (lifts.length) parts.push(t('Lifts you train most') + ': ' + lifts.map(l => nameOf(l.id)).join(', ') + '.')
  return parts.join('\n').slice(0, TEXT_MAX)
}
