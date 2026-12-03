import { describe, it, expect } from 'vitest'
import { reconcilePosts, applyPostLinks } from './post-link.js'

const W = (id, d, name) => ({ id, d, name, entries: [] })

describe('reconcilePosts', () => {
  it('records posts that carry a workout id the document lost (a restored reset)', () => {
    const S = { workouts: [W('w1', '2026-11-26', 'Legs'), W('w2', '2026-11-27', 'Push')], wposts: { w2: 'p2' } }
    const r = reconcilePosts(S, [{ id: 'p1', wid: 'w1', mine: true }, { id: 'p2', wid: 'w2', mine: true }])
    expect(r).toEqual({ wposts: { w1: 'p1' }, adopt: [] })
  })

  it('never replaces a link the document has, and skips posts of deleted workouts or being deleted', () => {
    const S = { workouts: [W('w1', '2026-11-26', 'Legs'), W('w3', '2026-11-28', 'Arms')], wposts: { w1: 'pA' }, postDel: ['p3'] }
    const r = reconcilePosts(S, [
      { id: 'pB', wid: 'w1', mine: true },        // w1 is published as pA already
      { id: 'p9', wid: 'gone', mine: true },      // its workout is not in this document
      { id: 'p3', wid: 'w3', mine: true },        // on its way out of the feed
    ])
    expect(r).toEqual({ wposts: {}, adopt: [] })
  })

  it('a waiting or taken-back workout follows the post the feed shows', () => {
    const S = { workouts: [W('w1', '2026-11-26', 'Legs'), W('w2', '2026-11-27', 'Push')], wposts: { w1: '', w2: '-' } }
    const r = reconcilePosts(S, [{ id: 'p1', wid: 'w1', mine: true }, { id: 'p2', wid: 'w2', mine: true }])
    expect(r.wposts).toEqual({ w1: 'p1', w2: 'p2' })
  })

  it('links a hand-written post to the one unpublished workout of the same day and name', () => {
    const S = { workouts: [W('w1', '2026-11-12', 'Nueva rutina'), W('w2', '2026-11-12', 'Cardio')] }
    const r = reconcilePosts(S, [{ id: 'p1', mine: true, workout: { d: '2026-11-12', name: ' nueva rutina ' } }])
    expect(r).toEqual({ wposts: {}, adopt: [{ id: 'p1', wid: 'w1' }] })
  })

  it('makes no guess: two fitting workouts, none, or one published already leave the post as it is', () => {
    const S = { workouts: [W('a', '2026-11-12', 'Legs'), W('b', '2026-11-12', 'Legs'), W('c', '2026-11-13', 'Push')], wposts: { c: 'pc' } }
    const r = reconcilePosts(S, [
      { id: 'p1', mine: true, workout: { d: '2026-11-12', name: 'Legs' } },
      { id: 'p2', mine: true, workout: { d: '2026-11-13', name: 'Push' } },
      { id: 'p3', mine: true, workout: { d: '2026-11-14', name: 'Pull' } },
      { id: 'p4', mine: true, text: 'no workout at all' },
    ])
    expect(r).toEqual({ wposts: {}, adopt: [] })
  })

  it('two hand-written posts of one workout: only the first one is linked', () => {
    const S = { workouts: [W('w1', '2026-11-12', 'Legs')] }
    const card = { d: '2026-11-12', name: 'Legs' }
    const r = reconcilePosts(S, [{ id: 'p1', mine: true, workout: card }, { id: 'p2', mine: true, workout: card }])
    expect(r.adopt).toEqual([{ id: 'p1', wid: 'w1' }])
  })

  it('leaves other people\'s posts alone', () => {
    const S = { workouts: [W('w1', '2026-11-12', 'Legs')] }
    const r = reconcilePosts(S, [{ id: 'p1', mine: false, wid: 'w1' }, { id: 'p2', mine: false, workout: { d: '2026-11-12', name: 'Legs' } }])
    expect(r).toEqual({ wposts: {}, adopt: [] })
  })
})

describe('applyPostLinks', () => {
  it('adds links in place without touching the rest of the document', () => {
    const s = { workouts: [W('w1', 'd', 'x'), W('w2', 'd', 'y')], wposts: { w2: 'p2', w9: '-' } }
    const before = JSON.stringify(s.workouts)
    expect(applyPostLinks(s, { w1: 'p1', w2: 'other', nope: 'p3' })).toBe(true)
    expect(s.wposts).toEqual({ w1: 'p1', w2: 'p2', w9: '-' })
    expect(JSON.stringify(s.workouts)).toBe(before)
    expect(applyPostLinks(s, { w1: 'p1' })).toBe(false)
  })
})
