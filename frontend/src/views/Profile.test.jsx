// @vitest-environment happy-dom
// Olympus Profile: the header and its counts, the Overview / Stats tabs (Posts only with a
// server profile), the calendar behind its header button, and the rows that reach the screens
// that used to be tabs.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import { todayISO } from '../lib/format.js'

const mocks = vi.hoisted(() => ({ nav: vi.fn(), params: new URLSearchParams(), profile: vi.fn(), calendar: vi.fn(), day: vi.fn(), plan: vi.fn() }))
vi.mock('react-router-dom', () => ({
  useNavigate: () => mocks.nav,
  useSearchParams: () => [mocks.params, next => { mocks.params = new URLSearchParams(next) }],
}))
vi.mock('../lib/social.js', async importOriginal => ({ ...(await importOriginal()), fetchProfile: (...a) => mocks.profile(...a) }))
// The three embedded screens have suites of their own; here only that the right one is shown.
vi.mock('./Stats.jsx', () => ({ default: ({ embedded }) => <div data-testid="stats">{embedded ? 'embedded stats' : 'stats'}</div> }))
vi.mock('./Measurements.jsx', () => ({ default: () => <div data-testid="measurements">measurements</div> }))
vi.mock('./Home.jsx', () => ({ BodyWeightCard: () => <div data-testid="bw">body weight</div> }))
vi.mock('../sheets.jsx', () => ({
  WorkoutRow: ({ w }) => <div className="wrow">{w.name}</div>,
  workoutDetailSheet: vi.fn(), logPastWorkoutSheet: vi.fn(), calendarSheet: mocks.calendar,
  dayWorkoutsSheet: mocks.day, dayOverrideSheet: mocks.plan,
}))
import Profile from './Profile.jsx'

let host, root
const render = () => act(async () => root.render(<Profile />))
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  mocks.params = new URLSearchParams()
  mocks.nav.mockReset(); mocks.profile.mockReset()
  useStore.setState(s => ({ S: { ...s.S, workouts: [{ id: 'w1', name: 'Push', d: todayISO(), start: 0, end: 0, entries: [] }], bodyweight: [] } }))
})
afterEach(() => { act(() => root.unmount()); host.remove(); useStore.setState({ user: null }) })
const button = label => [...host.querySelectorAll('button')].find(b => b.textContent === label || b.textContent.endsWith(label))

describe('Profile on a device kept local', () => {
  beforeEach(() => useStore.setState({ user: null }))

  it('shows training counts, this week and its workouts, and no Posts tab; the calendar is a button away', async () => {
    await render()
    expect(host.textContent).toContain('This week')
    expect(host.querySelector('.ov-day.on.now')).toBeTruthy()
    expect(host.querySelector('.wrow').textContent).toBe('Push')
    expect(host.textContent).toContain('Training on this device only.')
    expect([...host.querySelectorAll('.seg button')].map(b => b.textContent)).toEqual(['Overview', 'Stats'])
    act(() => host.querySelector('button[aria-label="Calendar"]').click())
    expect(mocks.calendar).toHaveBeenCalled()
    expect(mocks.profile).not.toHaveBeenCalled()
  })

  it('a day of the week is a button: a trained day lists its workouts, another day opens its plan', async () => {
    mocks.day.mockReset(); mocks.plan.mockReset()
    await render()
    act(() => host.querySelector('button.ov-day.on.now').click())
    expect(mocks.day).toHaveBeenCalledWith(todayISO(), [expect.objectContaining({ id: 'w1' })])
    act(() => host.querySelector('button.ov-day:not(.on)').click())
    expect(mocks.plan).toHaveBeenCalledTimes(1)
  })

  it('moves back through the weeks, never past today, and comes back with a tap on the name', async () => {
    const old = new Date(); old.setDate(old.getDate() - 9)
    const oldISO = `${old.getFullYear()}-${String(old.getMonth() + 1).padStart(2, '0')}-${String(old.getDate()).padStart(2, '0')}`
    useStore.setState(s => ({ S: { ...s.S, workouts: [...s.S.workouts, { id: 'w0', name: 'Legs', d: oldISO, start: 0, end: 0, entries: [] }] } }))
    await render()
    const prev = () => host.querySelector('button[aria-label="Previous week"]'), next = () => host.querySelector('button[aria-label="Next week"]')
    expect(next().disabled).toBe(true)
    expect(host.querySelector('.ov-nav-l b').textContent).toBe('This week')
    await act(async () => prev().click())
    expect(host.querySelector('.ov-nav-l b').textContent).toBe('Last week')
    expect(host.querySelector('.ov-day.now')).toBeNull()
    expect(next().disabled).toBe(false)
    const shown = [...host.querySelectorAll('.wrow')].map(n => n.textContent)
    expect(shown).not.toContain('Push')
    await act(async () => prev().click())
    expect(host.querySelector('.ov-nav-l small')).toBeTruthy()
    await act(async () => host.querySelector('.ov-nav-l').click())
    expect(host.querySelector('.ov-nav-l b').textContent).toBe('This week')
    expect(host.querySelector('.wrow').textContent).toBe('Push')
  })

  it('reaches Today, Plan, Exercises and Body from one row of shortcuts, and Settings from the gear', async () => {
    await render()
    const shortcuts = [...host.querySelectorAll('.prof-go-b')]
    expect(shortcuts.map(b => b.querySelector('.prof-go-l').textContent)).toEqual(['Today', 'Plan', 'Exercises', 'Body'])
    for (const [b, to] of shortcuts.map((b, i) => [b, ['/today', '/plan', '/library', '/body'][i]])) {
      act(() => b.click())
      expect(mocks.nav).toHaveBeenLastCalledWith(to)
    }
    act(() => host.querySelector('button[data-tour="settings"]').click())
    expect(mocks.nav).toHaveBeenLastCalledWith('/settings')
  })

  it('keeps the header to two buttons; the medals are their card in Overview', async () => {
    await render()
    expect(host.querySelectorAll('.hdr-actions > button').length).toBe(2)
    expect(host.querySelector('[data-tour="medals"]')).toBeTruthy()
    expect(host.querySelectorAll('.lrow').length).toBe(0)
  })

  it('opens the tab the address names; the old Body tab is gone from the profile', async () => {
    mocks.params = new URLSearchParams('tab=body')
    await render()
    expect(host.querySelector('[data-testid="bw"]')).toBeNull()
    expect(host.querySelector('[data-testid="measurements"]')).toBeNull()
    expect(host.textContent).toContain('This week')
    mocks.params = new URLSearchParams('tab=stats')
    await render()
    expect(host.textContent).toContain('embedded stats')
  })
})

describe('Profile with a server profile', () => {
  it('shows followers, following and posts from the server, and a Posts tab', async () => {
    useStore.setState({ user: { id: 'u_a', name: 'Anna Rossi' } })
    mocks.profile.mockResolvedValue({ user: { id: 'u_a', name: 'Anna Rossi', bio: 'Powerlifting', followers: 3, following: 2, posts: 1, me: true }, posts: [], next: null })
    await render()
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    expect(mocks.profile).toHaveBeenCalledWith('')
    expect(host.textContent).toContain('Powerlifting')
    const counts = [...host.querySelectorAll('.prof-counts button')].map(b => b.textContent)
    expect(counts).toEqual(['1Workouts', '3Followers', '2Following', '1Posts'])
    expect([...host.querySelectorAll('.seg button')].map(b => b.textContent)).toContain('Posts')
    // No picture of their own: one of the gods' portraits, the same for this profile everywhere.
    expect(host.querySelector('.avatar img')).toBeTruthy()
    expect(host.querySelector('.avatar').textContent).toBe('')
  })
})
