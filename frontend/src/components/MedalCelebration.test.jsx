// @vitest-environment happy-dom
// The celebration of a medal (components/Medals.jsx): it grows with the tier, plays and leaves by
// itself, and never has to be answered.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

const sound = vi.hoisted(() => ({ medalSound: vi.fn() }))
vi.mock('../lib/sound.js', async orig => ({ ...(await orig()), ...sound }))

import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { CELEBRATION, MedalCelebration, celebrate, celebrationOf } from './Medals.jsx'
import { TIERS } from '../lib/medals.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const medal = (tier, id = tier) => ({ id, tier, title: 'Medal ' + id, desc: 'What it is for', fun: tier === 'gold' ? 'As heavy as a lion' : '', icon: 'medal', earned: true })

let root, host
beforeEach(() => {
  vi.useFakeTimers()
  sound.medalSound.mockClear()
  useUI.setState({ sheets: [] })
  useStore.setState({ S: { ...JSON.parse(JSON.stringify(DEF)), sound: true } })
  host = document.createElement('div'); document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<MemoryRouter><MedalCelebration /></MemoryRouter>))
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers() })
const shown = () => host.querySelector('.mdl-cele')

describe('medal celebration', () => {
  // Telos: calm by default — every tier is the same quiet banner, and none of it makes a sound.
  it('every tier is the same quiet banner at the top', () => {
    for (const tier of TIERS) expect(celebrationOf(medal(tier)), tier).toEqual({ kind: 'banner', stay: 4200, confetti: 0, sparks: 0 })
    expect(celebrationOf({ tier: 'unknown' })).toBe(CELEBRATION.bronze)
  })

  it('shows a banner with the medal, its tier and what it is, and nothing else', () => {
    for (const tier of TIERS) {
      act(() => celebrate([medal(tier)]))
      expect(shown().className, tier).toContain('mdl-cele-banner')
      expect(shown().className, tier).toContain('tier-' + tier)
      for (const loud of ['.mdl-confetti', '.mdl-pop', '.mdl-sparks', '.mdl-rays', '.mdl-shock', '.mdl-stage', '.mdl-stage-flash']) {
        expect(host.querySelector(loud), tier + ' ' + loud).toBe(null)
      }
      expect(host.querySelector('.mdl-banner').textContent).toContain('Medal ' + tier)
      act(() => { vi.advanceTimersByTime(CELEBRATION[tier].stay + 50) })
      expect(shown(), tier).toBe(null)
    }
  })

  it('carries what the medal means, when it says something', () => {
    act(() => celebrate([medal('gold')]))
    expect(host.querySelector('.mdl-banner').textContent).toContain('As heavy as a lion')
  })

  it('plays no sound', () => {
    for (const tier of TIERS) {
      act(() => celebrate([medal(tier)]))
      act(() => { vi.advanceTimersByTime(CELEBRATION[tier].stay + 50) })
    }
    expect(sound.medalSound).not.toHaveBeenCalled()
  })

  it('leaves by itself, then shows the next one; a tap sends it away sooner', () => {
    act(() => celebrate([medal('silver', 'a'), medal('bronze', 'b')]))
    expect(host.querySelector('.mdl-banner').textContent).toContain('Medal a')
    expect(host.querySelector('.mdl-banner').textContent).toContain('+1')
    act(() => { vi.advanceTimersByTime(CELEBRATION.silver.stay + 50) })
    expect(host.querySelector('.mdl-banner').textContent).toContain('Medal b')
    act(() => host.querySelector('.mdl-banner-x').click())
    expect(shown()).toBe(null)
  })

  it('a tap on the medal opens what it is', () => {
    act(() => celebrate([medal('gold')]))
    act(() => host.querySelector('.mdl-banner').click())
    expect(shown()).toBe(null)
    expect(useUI.getState().sheets.length).toBe(1)
  })
})
