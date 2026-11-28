// @vitest-environment happy-dom
// Olympus: an Elite+ badge carries a "?" that opens what Elite+ means for this lift and person;
// the other levels show the badge alone.
import React, { act } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useUI } from '../store/useUI.js'
import { LevelBadge, levelLabel } from './StrengthLevels.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const roots = []
function render(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  roots.push(root)
  act(() => root.render(el))
  return host
}
afterEach(() => { act(() => roots.splice(0).forEach(r => r.unmount())); document.body.innerHTML = ''; useUI.setState({ sheets: [] }) })

const info = { name: 'barbell bench press', value: '195 kg', who: 'Male · Age 28 · 80 kg', type: 'load' }

describe('level badge', () => {
  it('names the new level', () => {
    expect(levelLabel('elite-plus')).toBe('Elite+')
  })
  it('shows no "?" below Elite+', () => {
    const host = render(<LevelBadge level="elite" info={info} />)
    expect(host.querySelector('.sl-badge').textContent).toBe('Elite')
    expect(host.querySelector('.sl-why')).toBe(null)
  })
  it('at Elite+, the "?" opens the explanation with the lift, the figure and who it is for', () => {
    const host = render(<LevelBadge level="elite-plus" info={info} />)
    expect(host.querySelector('.sl-badge.lvl-elite-plus').textContent).toBe('Elite+')
    act(() => host.querySelector('.sl-why').click())
    const sheet = useUI.getState().sheets.at(-1)
    const page = render(sheet.render(() => {}))
    expect(page.textContent).toContain('Elite+: competition level')
    expect(page.textContent).toContain('barbell bench press at 195 kg')
    expect(page.textContent).toContain('Male · Age 28 · 80 kg')
    expect(page.textContent).toContain('100 IPF GL points')
  })
  it('for an exercise without a weight it gives the percentile rule', () => {
    const host = render(<LevelBadge level="elite-plus" info={{ ...info, type: 'reps', value: '31 reps' }} />)
    act(() => host.querySelector('.sl-why').click())
    const page = render(useUI.getState().sheets.at(-1).render(() => {}))
    expect(page.textContent).toContain('99.5th percentile')
  })
})
