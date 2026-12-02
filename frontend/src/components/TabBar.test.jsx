// @vitest-environment happy-dom
// The tab bar is fixed on screen and re-renders on every store write — once a second for the
// whole of a rest. Its buttons must survive that: a component declared inside the render body is
// a new function each time, which React reads as a different type and rebuilds from scratch.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import TabBar from './TabBar.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useSocial } from '../store/useSocial.js'

const route = vi.hoisted(() => ({ pathname: '/home' }))
vi.mock('react-router-dom', () => ({
  useNavigate: () => () => {},
  useLocation: () => ({ pathname: route.pathname }),
}))

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root, originalS, originalUser

beforeEach(() => {
  const store = useStore.getState()
  originalS = store.S
  originalUser = store.user
  useStore.setState({ S: JSON.parse(JSON.stringify(DEF)), user: { id: 1, name: 'test' } })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  route.pathname = '/home'
  act(() => root.unmount())
  host.remove()
  useStore.setState({ S: originalS, user: originalUser })
})

const tabs = () => [...host.querySelectorAll('#tabbar button')]
const start = () => host.querySelector('#tabbar button.start')

describe('the tab bar across a store write', () => {
  it('keeps the very same buttons instead of rebuilding them every tick', () => {
    act(() => { root.render(<TabBar onStart={() => {}} />) })
    const before = tabs()
    expect(before).toHaveLength(5)   // Telos: Today, Plan, Progress, Club, and the Start bubble

    // What a rest does once a second: S is replaced, so everything reading it re-renders.
    act(() => { useStore.getState().update(s => { s.restSec = 91 }, false) })

    const after = tabs()
    expect(after).toHaveLength(before.length)
    after.forEach((el, i) => expect(el).toBe(before[i]))
  })

  it('still lights the tab for the route it is on, and follows a change of state', () => {
    act(() => { root.render(<TabBar onStart={() => {}} />) })
    expect(tabs().map(b => b.className)).toEqual(['on', '', '', '', 'start'])

    act(() => { useStore.getState().update(s => { s.active = { id: 'a', entries: [], cur: 0 } }, false) })
    expect(start().className).toBe('start rec')
    expect(tabs()[0].className).toBe('on')
  })

  // Each tab owns the screens reached from it. You — the profile, body, library and settings —
  // opens from the avatar on every main screen, so its screens light no tab.
  it('lights the tab that owns the screen, and none for You', () => {
    const lit = path => {
      route.pathname = path
      act(() => { root.render(<TabBar onStart={() => {}} />) })
      return tabs().slice(0, 4).map(b => b.className === 'on')
    }
    for (const path of ['/home', '/today', '/checkin']) expect(lit(path), path).toEqual([true, false, false, false])
    for (const path of ['/plan', '/plan/r/abc']) expect(lit(path), path).toEqual([false, true, false, false])
    for (const path of ['/stats', '/history', '/muscles', '/structural-balance', '/medals']) expect(lit(path), path).toEqual([false, false, true, false])
    for (const path of ['/club', '/u/abc', '/post/1', '/notifications', '/chats']) expect(lit(path), path).toEqual([false, false, false, true])
    for (const path of ['/profile', '/settings/about', '/library', '/body', '/measurements']) expect(lit(path), path).toEqual([false, false, false, false])
  })
})

// One icon per concept. Every tab carries its name under the icon; Start is the play bubble it
// always was, whether or not a session runs, with its name for screen readers.
describe('the tab icons and labels', () => {
  const icon = el => el.querySelector('svg')?.getAttribute('data-icon')
  const label = el => el.querySelector('span:last-child').textContent
  it('labels every tab and uses one icon per concept', () => {
    act(() => { root.render(<TabBar onStart={() => {}} />) })
    expect(tabs().map(icon)).toEqual(['house', 'calendar', 'chart', 'people', 'play'])
    expect(tabs().map(label)).toEqual(['Today', 'Plan', 'Progress', 'Club', 'Workout'])

    act(() => { useStore.getState().update(s => { s.active = { id: 'a', entries: [], cur: 0 } }, false) })
    expect(icon(start())).toBe('play')
    expect(label(start())).toBe('Resume')
  })

  it('shows a minimized session’s running time in the bubble, still named Resume', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(2026, 9, 5, 18, 0, 0))
      act(() => { useStore.getState().update(s => { s.active = { id: 'a', entries: [], cur: 0, start: Date.now() - 754_000 } }, false) })
      act(() => { root.render(<TabBar onStart={() => {}} />) })
      const bubble = start()
      const time = () => bubble.querySelector('.tab-time').textContent
      expect(time()).toBe('12:34')
      expect(bubble.getAttribute('aria-label')).toBe('Resume')
      act(() => { vi.advanceTimersByTime(2000) })
      expect(time()).toBe('12:36')
      expect(start()).toBe(bubble)   // the same button, only its text ticks

      // a past workout being edited has no clock running
      act(() => { useStore.getState().update(s => { s.active.editingWorkoutId = 'w1' }, false) })
      expect(bubble.querySelector('.tab-time')).toBeNull()
      expect(label(start())).toBe('Edit workout')
    } finally { vi.useRealTimers() }
  })
})

// Unread notifications and follow requests show as a count on Club, where they are read.
describe('the notification badge on Club', () => {
  afterEach(() => useSocial.setState({ unread: 0, requests: 0 }))
  it('counts unread notifications and waiting requests, and names them', () => {
    useSocial.setState({ unread: 2, requests: 1 })
    act(() => { root.render(<TabBar onStart={() => {}} />) })
    const club = () => tabs()[3]
    expect(club().querySelector('.tab-badge').textContent).toBe('3')
    expect(club().getAttribute('aria-label')).toBe('Club, New notifications')
    act(() => { useSocial.setState({ unread: 12, requests: 0 }) })
    expect(club().querySelector('.tab-badge').textContent).toBe('9+')
    act(() => { useSocial.setState({ unread: 0, requests: 0 }) })
    expect(club().querySelector('.tab-badge')).toBeNull()
  })
})
