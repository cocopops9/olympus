// @vitest-environment happy-dom
// The first run (views/Onboarding.jsx): five questions with defaults, a plan built from them, and
// one action at the end. Leaving early changes nothing but "never ask again".
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ nav: vi.fn(), startFlow: vi.fn(), sync: vi.fn(() => Promise.resolve(true)) }))
vi.mock('react-router-dom', () => ({ useNavigate: () => m.nav }))
vi.mock('../sheets.jsx', () => ({
  startFlow: m.startFlow,
  planCopy: id => ({ name: 'Plan ' + id, about: 'About ' + id }),
}))
vi.mock('../lib/mobile.js', async orig => ({ ...(await orig()), MOBILE: false, syncReminder: m.sync }))

import Onboarding, { useOnboarding } from './Onboarding.jsx'
import { DEF, useStore } from '../store/useStore.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root, original
beforeEach(() => {
  vi.useFakeTimers()
  original = useStore.getState().S
  useStore.setState({ S: JSON.parse(JSON.stringify(DEF)) })
  useOnboarding.setState({ open: true })
  m.nav.mockClear(); m.startFlow.mockClear()
  host = document.createElement('div'); document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<Onboarding />))
})
afterEach(() => { act(() => root.unmount()); host.remove(); useStore.setState({ S: original }); vi.useRealTimers() })

const S = () => useStore.getState().S
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const tap = el => act(() => { el.click() })
const radio = title => [...host.querySelectorAll('[role="radio"]')].find(b => b.querySelector('b')?.textContent === title)
const title = () => host.querySelector('h1').textContent

describe('the first run', () => {
  it('opens on the promise, with a way out that changes nothing but asking again', () => {
    expect(title()).toBe('Train on purpose.')
    tap(button('I already have a plan'))
    expect(S().routines).toEqual([])
    expect(S().onboarding).toMatchObject({ skipped: true })
    expect(S().hints.welcomed).toBe(true)
    expect(useOnboarding.getState().open).toBe(false)
    expect(m.nav).toHaveBeenCalledWith('/home')
  })

  it('asks five questions one at a time, each with an answer already picked, and fills the bar', () => {
    tap(button('Get started'))
    const asked = []
    for (let i = 0; i < 5; i++) {
      asked.push(title())
      expect(host.querySelector('.onb-bar').getAttribute('aria-valuenow')).toBe(String(i + 1))
      expect(host.querySelectorAll('.onb-bar i.on').length).toBe(i + 1)
      if (i !== 2) expect(host.querySelector('[role="radio"][aria-checked="true"]')).not.toBeNull()
      tap(button('Continue'))
    }
    expect(asked).toEqual(['What brings you to Telos?', 'How long have you been lifting?', 'Which days can you train?', 'Where do you train?', 'When should we remind you?'])
  })

  it('goes back a question, and will not go on with no day picked', () => {
    tap(button('Get started'))
    tap(button('Continue')); tap(button('Continue'))
    expect(title()).toBe('Which days can you train?')
    for (const d of host.querySelectorAll('.onb-day[aria-pressed="true"]')) tap(d)
    expect(button('Continue').disabled).toBe(true)
    expect(host.textContent).toContain('Pick at least one day.')
    tap(host.querySelector('[aria-label="Back"]'))
    expect(title()).toBe('How long have you been lifting?')
  })

  it('builds the plan from the answers, shows it, and starts its first session', () => {
    tap(button('Get started'))
    tap(radio('Get stronger')); tap(button('Continue'))
    tap(radio('A year or two')); tap(button('Continue'))
    tap(button('Continue'))                                   // Monday, Wednesday, Friday
    tap(button('Continue'))                                   // a full gym
    tap(radio('Morning')); tap(button('Continue'))
    expect(title()).toBe('Building your plan…')
    // written at once, shown after the moment it takes
    expect(S().onboarding).toMatchObject({ goal: 'strength', level: 'some', place: 'gym', planId: '5x5' })
    expect(S().routines).toHaveLength(3)
    expect(S().reminder).toMatchObject({ on: true, time: '07:30' })
    act(() => { vi.advanceTimersByTime(2200) })
    expect(host.querySelector('.onb-eyebrow').textContent).toBe('Your plan is ready')
    expect(title()).toBe('Plan 5x5')
    expect(host.querySelectorAll('.onb-wd.on').length).toBe(3)
    expect(host.querySelector('.onb-first h2').textContent).toBe(S().routines[0].name)
    tap(button('Start your first workout'))
    expect(m.startFlow).toHaveBeenCalledWith([S().routines[0].id])
    expect(useOnboarding.getState().open).toBe(false)
  })

  it('skipping a question leaves at once, like the way out on the first screen', () => {
    tap(button('Get started'))
    tap(button('Skip'))
    expect(S().routines).toEqual([])
    expect(S().onboarding).toMatchObject({ skipped: true })
  })
})
