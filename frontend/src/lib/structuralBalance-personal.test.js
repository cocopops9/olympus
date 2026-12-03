// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { GROUPS, RULES, catalogue, cleanPlan, personalTemplate, rulePlan, personalRoleId, describeContext, localDescription, mostTrained, MAX_GROUPS } from './structuralBalance-personal.js'
import { TEMPLATES, EVALUATION_MODES } from './structuralBalanceTemplates.js'
import { computeBalance, overrideKey } from './structuralBalance.js'
import { TRAINING_STYLES } from './coach-profile.js'

const NOW = Date.parse('2026-12-01T12:00:00Z')
const allGroups = () => GROUPS.map(g => ({ id: g.id, roles: g.roles.map(r => personalRoleId(g.id, r)) }))

describe('the personal balance takes every number from a published table', () => {
  it('copies each role of every group with its own target, anchor and exercises', () => {
    // Every group at once (the exclusive one dropped by cleanPlan is covered by its own template).
    for (const pair of [['poliquinUpper', 'poliquinLower', 'atgLegs'], ['powerlifting', 'atgUpper']]) {
      const tpl = personalTemplate({ groups: allGroups().filter(g => pair.includes(g.id)) })
      for (const role of tpl.roles) {
        const g = GROUPS.find(x => x.id === role.group)
        const src = TEMPLATES[g.template].roles.find(r => personalRoleId(g.id, r.id) === role.id)
        expect(src, role.id).toBeTruthy()
        for (const k of ['evaluationMode', 'targetPct', 'targetPctFemale', 'reps', 'repsTarget', 'repsTargetFemale', 'label', 'exerciseIds']) expect(role[k]).toEqual(src[k])
        expect(role.anchorRoleId || null).toBe(src.anchorRoleId ? personalRoleId(g.id, src.anchorRoleId) : null)
        expect(role.source).toBe(TEMPLATES[g.template].label)
      }
    }
  })

  it('every anchor a role names is in the same personal template', () => {
    for (const style of Object.keys(RULES)) {
      const tpl = personalTemplate(rulePlan({ coachProfile: { styles: [style] } }))
      const ids = new Set(tpl.roles.map(r => r.id))
      for (const r of tpl.roles) if (r.anchorRoleId) expect(ids.has(r.anchorRoleId), r.id).toBe(true)
    }
  })

  it('scores like the table it came from', () => {
    const S = { workouts: [{ d: '2026-11-20', start: NOW - 864e5 * 10, entries: [{ id: '0043', sets: [{ done: true, w: 160, r: 1 }] }, { id: '0025', sets: [{ done: true, w: 110, r: 1 }] }] }] }
    const tpl = personalTemplate({ groups: [{ id: 'powerlifting', roles: ['powerlifting__bench'] }] })
    const mine = computeBalance(S, tpl).find(r => r.roleId === 'powerlifting__bench')
    const theirs = computeBalance(S, TEMPLATES.thibaudeauPowerlifting).find(r => r.roleId === 'bench')
    expect(mine.actualPct).toBeCloseTo(theirs.actualPct)
    expect(mine.status).toBe(theirs.status)
    expect(mine.targetPct).toBe(75)
    // its exercise choice is kept apart from the table's own
    expect(overrideKey(tpl, tpl.roles[1])).toBe('personal:powerlifting__bench')
  })
})

describe('cleanPlan', () => {
  it('drops unknown ids, brings anchors back, and keeps the first of two exclusive groups', () => {
    const p = cleanPlan({
      text: '  I lift.  ', summary: 'Strength.',
      groups: [
        { id: 'constructor', roles: ['x'] },
        { id: 'powerlifting', roles: ['powerlifting__deadlift', 'made_up'] },
        { id: 'poliquinLower', roles: ['poliquinLower__frontSquat'] },
        { id: 'atgLegs', roles: ['nordicCurl'] },
        { id: 'poliquinUpper', roles: ['poliquinUpper__dips'] },
        { id: 'atgUpper', roles: ['atgUpper__pullups'] },
      ],
      reasons: { powerlifting__deadlift: 'Your meet lift.', poliquinLower__frontSquat: 'gone', __proto__: { x: 1 } },
    })
    expect(p.groups).toEqual([
      { id: 'powerlifting', roles: ['powerlifting__squat', 'powerlifting__deadlift'] },
      { id: 'atgLegs', roles: ['atgLegs__nordicCurl'] },
      { id: 'poliquinUpper', roles: ['poliquinUpper__narrowBench', 'poliquinUpper__dips'] },
    ])
    expect(p.groups.length).toBe(MAX_GROUPS)
    expect(p.reasons).toEqual({ powerlifting__deadlift: 'Your meet lift.' })
    expect(p.text).toBe('I lift.')
    expect(p.by).toBe('ai')
  })

  it('is null for nothing, junk, or a group with only its anchor', () => {
    expect(cleanPlan(null)).toBe(null)
    expect(cleanPlan({ groups: 'x' })).toBe(null)
    expect(cleanPlan({ groups: [{ id: 'powerlifting', roles: ['powerlifting__squat'] }] })).toBe(null)
    expect(personalTemplate(undefined)).toBe(null)
  })
})

describe('the catalogue sent to the server', () => {
  it('fits the server\'s bounds (api/hercules.js BALANCE, cleanId)', () => {
    const c = catalogue()
    expect(c.length).toBeLessThanOrEqual(8)
    for (const g of c) {
      expect(g.id).toMatch(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/)
      expect(g.roles.length).toBeLessThanOrEqual(12)
      for (const r of g.roles) expect(r.id).toMatch(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/)
      expect(g.roles.filter(r => r.anchor).length).toBeLessThanOrEqual(1)
    }
    // the load-ratio groups carry their anchor, the ATG ones have none
    expect(c.find(g => g.id === 'powerlifting').roles.find(r => r.anchor).id).toBe('powerlifting__squat')
    expect(c.find(g => g.id === 'atgLegs').roles.some(r => r.anchor)).toBe(false)
    expect(JSON.stringify(c).length).toBeLessThan(6000)
  })
})

describe('without the AI', () => {
  it('has a rule for every training style, and Poliquin\'s two groups without one', () => {
    for (const s of TRAINING_STYLES) expect(RULES[s.id], s.id).toBeTruthy()
    expect(rulePlan({}).groups.map(g => g.id)).toEqual(['poliquinUpper', 'poliquinLower'])
    const pl = rulePlan({ coachProfile: { styles: ['powerlifting'] } }, 'meet in March')
    expect(pl.by).toBe('rule')
    expect(pl.text).toBe('meet in March')
    expect(pl.groups[0]).toEqual({ id: 'powerlifting', roles: ['powerlifting__squat', 'powerlifting__bench', 'powerlifting__deadlift', 'powerlifting__militaryPress'] })
    expect(pl.groups[1].roles).not.toContain('atgLegs__stepUp')
    // a bodybuilder's legs leave the power clean out
    expect(rulePlan({ coachProfile: { styles: ['bodybuilding'] } }).groups[1].roles).toEqual(['poliquinLower__highBarSquat', 'poliquinLower__frontSquat', 'poliquinLower__deadlift'])
    // two styles: the first one's groups first, exclusions kept, at most three groups
    const two = rulePlan({ coachProfile: { styles: ['powerlifting', 'strength'] } })
    expect(two.groups.map(g => g.id)).toEqual(['powerlifting', 'atgLegs', 'poliquinUpper'])
  })
})

describe('what the AI reads', () => {
  beforeEach(() => localStorage.clear())
  const S = {
    coachProfile: { styles: ['powerlifting'], goals: 'Meet in March' },
    workouts: [1, 2, 3].map(i => ({ d: '2026-11-2' + i, start: NOW - i * 864e5, end: NOW - i * 864e5 + 36e5, entries: [{ id: '0043', sets: [{ done: true, w: 140, r: 3 }] }, ...(i === 1 ? [{ id: '0025', sets: [{ done: true, w: 100, r: 3 }] }] : [])] })),
  }

  it('is the profile, their own memory, their data and lifts, not the app\'s hidden notes', () => {
    localStorage.setItem('olympus_memory_notes_u1', JSON.stringify([{ id: 'n1', text: 'Lower back gets sore', by: 'chat', ts: 1 }]))
    localStorage.setItem('olympus_memory_hidden_u1', JSON.stringify({ insights: ['SECRET insight'], ts: 1, upTo: 1 }))
    const ctx = describeContext('u1', S, NOW)
    expect(ctx).toMatch(/powerlifting/)
    expect(ctx).toMatch(/Meet in March/)
    expect(ctx).toMatch(/Lower back gets sore/)
    expect(ctx).toMatch(/MOST TRAINED/)
    expect(ctx).not.toMatch(/SECRET/)
  })

  it('counts sessions per exercise, most first, in the window only', () => {
    const old = { d: '2025-01-01', start: NOW - 400 * 864e5, entries: [{ id: '0025', sets: [{ done: true, w: 1, r: 1 }] }] }
    expect(mostTrained({ workouts: [...S.workouts, old] }, { now: NOW })).toEqual([{ id: '0043', n: 3 }, { id: '0025', n: 1 }])
  })

  it('writes a description from the profile when there is no AI', () => {
    localStorage.setItem('olympus_memory_notes_u1', JSON.stringify([{ id: 'n1', text: 'Trains at 7 am', by: 'you', ts: 1 }]))
    const text = localDescription('u1', S, NOW)
    expect(text).toMatch(/Powerlifting/)
    expect(text).toMatch(/Meet in March/)
    expect(text).toMatch(/Trains at 7 am/)
  })
})

describe('the groups', () => {
  it('name only roles their table has, and only load-ratio groups have an anchor', () => {
    for (const g of GROUPS) {
      const roles = g.roles.map(id => TEMPLATES[g.template].roles.find(r => r.id === id))
      expect(roles.every(Boolean), g.id).toBe(true)
      const anchors = roles.filter(r => r.evaluationMode === EVALUATION_MODES.LOAD_RATIO && !r.anchorRoleId)
      for (const r of roles) if (r.anchorRoleId) expect(g.roles).toContain(r.anchorRoleId)
      expect(anchors.length).toBeLessThanOrEqual(1)
    }
  })
})
