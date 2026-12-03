// @vitest-environment happy-dom
// A post is a workout published to the feed: the pencil on your own post opens the workout's own
// sheet (the one History opens), deleting it offers to take it out of the feed or to delete the
// workout, and "New post" starts from a workout that is not in the feed yet.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'

const mocks = vi.hoisted(() => ({ nav: vi.fn(), detail: vi.fn() }))
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.nav }))
vi.mock('../sheets.jsx', () => ({
  workoutDetailSheet: (...a) => mocks.detail(...a),
  WorkoutRow: ({ w, onClick }) => <button className="wrow" onClick={onClick}>{w.name}</button>,
}))
import { PostCard, composeSheet } from './Social.jsx'

const workout = (id, name) => ({ id, name, d: '2026-11-22', start: 1000, end: 1000 + 60000, entries: [{ id: '0025', sets: [{ w: 100, r: 5, done: true }] }] })
const me = { id: 'u1', name: 'Me' }
const postOf = wid => ({ id: 'p1', ts: 1, text: 'legs', wid, mine: true, author: me, workout: null, photos: [], likes: 0, liked: false, reactions: {}, comments: [] })

let host, root, base
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  mocks.detail.mockReset()
  base = useStore.getState().S
  useStore.setState({ user: me })
  useStore.getState().update(s => { s.workouts = [workout('w1', 'Legs'), workout('w2', 'Push')]; s.wposts = { w1: 'p1' }; s.active = null })
  useUI.getState().closeAll()
})
afterEach(() => {
  act(() => root.unmount()); host.remove()
  useUI.getState().closeAll()
  useStore.getState().update(s => { s.workouts = base.workouts; s.wposts = base.wposts; s.active = base.active })
})

const renderSheets = () => act(() => root.render(<>{useUI.getState().sheets.map(x => <div key={x.id}>{x.render(() => useUI.getState().closeSheet(x.id))}</div>)}</>))

describe('a post is a published workout', () => {
  it('the pencil on your post opens the workout itself, coming back to the feed', () => {
    act(() => root.render(<PostCard post={postOf('w1')} />))
    const pencil = host.querySelector('button[aria-label="Edit post"]')
    act(() => pencil.click())
    expect(mocks.detail).toHaveBeenCalledTimes(1)
    expect(mocks.detail.mock.calls[0][0].id).toBe('w1')
    expect(mocks.detail.mock.calls[0][1]).toEqual({ returnTo: '/home' })
  })

  it('deleting your post offers to take it out of the feed or to delete the workout', () => {
    act(() => root.render(<PostCard post={postOf('w1')} />))
    act(() => host.querySelector('button[aria-label="Delete post"]').click())
    renderSheets()
    const labels = [...host.querySelectorAll('button')].map(b => b.textContent)
    expect(labels).toContain('Remove from feed')
    expect(labels).toContain('Delete workout')
  })

  it('"New post" lists only the workouts not in the feed, and picking one opens its post to publish', () => {
    act(() => { composeSheet() })
    renderSheets()
    const rows = [...host.querySelectorAll('.wrow')].map(b => b.textContent)
    expect(rows).toEqual(['Push'])
    act(() => host.querySelector('.wrow').click())
    renderSheets()
    expect(host.textContent).toContain('Publish to feed')
  })
})
