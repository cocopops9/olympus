// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEF, useStore } from '../store/useStore.js'
import BodyPager from './BodyPager.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host
let root

// Same as BodyMap.test.jsx: warm the lazily imported geometry so the waits cover rendering only.
beforeAll(() => import('../lib/body-paths.js'))

beforeEach(() => {
  useStore.setState({ S: structuredClone(DEF), user: null })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

async function render(props = {}) {
  await act(async () => { root.render(<BodyPager onMuscle={() => {}} {...props} />) })
  await vi.waitFor(() => expect(host.querySelectorAll('.bmp-flat')).toHaveLength(2))
}

const port = () => host.querySelector('.bmp-port')
const shownSide = () => port().dataset.side
const pages = () => [...host.querySelectorAll('.bmp-face')]
const segment = label => [...host.querySelectorAll('.bmp-seg button')].find(b => b.textContent === label)

function pointer(type, x, y = 100, target = port()) {
  const event = new Event(type, { bubbles: true })
  Object.assign(event, { pointerId: 1, pointerType: 'touch', clientX: x, clientY: y })
  act(() => target.dispatchEvent(event))
}

describe('BodyPager', () => {
  it('shows one side at a time and keeps the hidden one out of reach', async () => {
    await render()
    expect(shownSide()).toBe('front')
    expect(pages()[0].hasAttribute('inert')).toBe(false)
    expect(pages()[1].hasAttribute('inert')).toBe(true)
    expect(pages()[1].getAttribute('aria-hidden')).toBe('true')
  })

  it('turns round from the Front | Back control', async () => {
    await render()
    act(() => segment('Back side').click())
    expect(shownSide()).toBe('back')
    expect(host.querySelector('.bmp-turn').style.transform).toMatch(/^rotateY\(180deg\)/)
    expect(pages()[0].hasAttribute('inert')).toBe(true)
    act(() => segment('Front').click())
    expect(shownSide()).toBe('front')
  })

  it('turns round by itself for a muscle only the other side shows', async () => {
    await render({ selected: 'chest' })
    expect(shownSide()).toBe('front')
    await render({ selected: 'hamstring' })
    expect(shownSide()).toBe('back')
    await render({ selected: 'deltoids' })     // seen from either side: stays put
    expect(shownSide()).toBe('back')
    await render({ selected: 'abs' })
    expect(shownSide()).toBe('front')
  })

  it('a sideways drag turns the body, records the hint as seen, and swallows the click it leaves', async () => {
    const onMuscle = vi.fn()
    await render({ onMuscle })
    expect(host.querySelector('.bmp-finger')).not.toBeNull()
    const chest = host.querySelector('.bm-m[aria-label="Chest"]')
    pointer('pointerdown', 300, 100, chest)
    pointer('pointermove', 260, 102, chest)
    // Mid-drag the body is turned by hand, part of the way round.
    expect(host.querySelector('.bmp-turn').style.transform).toMatch(/^rotateY\(-\d/)
    pointer('pointermove', 100, 104, chest)
    pointer('pointerup', 100, 104, chest)
    act(() => chest.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(onMuscle).not.toHaveBeenCalled()
    expect(shownSide()).toBe('back')
    expect(useStore.getState().S.hints.bodyTurned).toBe(true)
    expect(host.querySelector('.bmp-finger')).toBeNull()
    // Swiping the other way brings the front back.
    pointer('pointerdown', 100)
    pointer('pointermove', 140, 101)
    pointer('pointermove', 300, 102)
    pointer('pointerup', 300, 102)
    expect(shownSide()).toBe('front')
  })

  it('a short drag or a vertical one leaves the side alone, and a tap still picks a muscle', async () => {
    const onMuscle = vi.fn()
    await render({ onMuscle })
    pointer('pointerdown', 200)
    pointer('pointermove', 225, 102)                 // past the slop, short of a commit
    pointer('pointerup', 225, 102)
    expect(shownSide()).toBe('front')
    pointer('pointerdown', 200, 100)
    pointer('pointermove', 205, 180)                 // the sheet's scroll
    pointer('pointerup', 205, 180)
    expect(shownSide()).toBe('front')
    const chest = host.querySelector('.bm-m[aria-label="Chest"]')
    pointer('pointerdown', 150, 100, chest)
    pointer('pointerup', 150, 100, chest)
    act(() => chest.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(onMuscle).toHaveBeenCalledWith('chest')
  })

  it('does not show the finger to someone who has turned the body by hand', async () => {
    useStore.setState({ S: { ...structuredClone(DEF), hints: { bodyTurned: true } } })
    await render()
    expect(host.querySelector('.bmp-finger')).toBeNull()
  })

  it('shows the finger on the first three opens only, counting each', async () => {
    for (let open = 1; open <= 3; open++) {
      await render({ key: open })
      expect(host.querySelector('.bmp-finger')).not.toBeNull()
      expect(useStore.getState().S.hints.bodyTurnHints).toBe(open)
    }
    await render({ key: 4 })
    expect(host.querySelector('.bmp-finger')).toBeNull()
    expect(useStore.getState().S.hints.bodyTurnHints).toBe(3)
  })

  it('the finger steps aside when the Front | Back control is used', async () => {
    await render()
    act(() => segment('Back side').click())
    expect(host.querySelector('.bmp-finger')).toBeNull()
  })
  it('shades by fixed thresholds when given them, as the Stats fatigue and strength views need', async () => {
    // Relative to the chest, 12 of 20 is step 3; on the fixed scale anything from 10 is step 4.
    const thresholds = [{ at: 0.5, level: 1 }, { at: 10, level: 4 }]
    await render({ load: { chest: 20, biceps: 12, abs: 1 }, thresholds })
    expect(host.querySelector('.bm-m[aria-label="Biceps"]').classList.contains('l4')).toBe(true)
    expect(host.querySelector('.bm-m[aria-label="Abs"]').classList.contains('l1')).toBe(true)
  })

  it('keeps a drag on the body from paging the card around it', async () => {
    await render()
    expect(port().hasAttribute('data-swipe-ignore')).toBe(true)
  })
  it('keeps the solid and its source drawings out of reach of taps and assistive tech, and falls back to the flat drawing without WebGL', async () => {
    const onMuscle = vi.fn()
    await render({ onMuscle })
    const canvas = host.querySelector('canvas.bmp-gl')
    expect(canvas.getAttribute('aria-hidden')).toBe('true')
    expect(host.querySelector('.bmp-src').getAttribute('aria-hidden')).toBe('true')
    expect(host.querySelector('.bmp-src [tabindex], .bmp-src [role], .bmp-src [aria-label]')).toBeNull()
    // Only the flat drawings name the muscles, and they take the taps.
    const named = [...host.querySelectorAll('.bm-m[aria-label]')]
    expect(named.length).toBeGreaterThan(0)
    named.forEach(path => expect(path.closest('.bmp-flat')).not.toBeNull())
    act(() => host.querySelector('.bmp-flat .bm-m[aria-label="Chest"]').dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(onMuscle).toHaveBeenCalledWith('chest')
    // This test environment has no WebGL: the flat drawing shows.
    expect(host.querySelector('.bmp-stage').classList.contains('solid')).toBe(false)
    // At rest the body is not turning, so the flat drawing (the one taps reach) is the one on screen.
    expect(host.querySelector('.bmp-stage').hasAttribute('data-turning')).toBe(false)
  })

})
