// @vitest-environment happy-dom
// The workout picture's way out on the Android app (2026-12-31): a button that opens Instagram's
// own story or post editor with the matching shape, and the share sheet when that cannot be done.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'

const mobile = vi.hoisted(() => ({ MOBILE: true, isAndroid: vi.fn(), shareExportBlob: vi.fn(), shareToInstagram: vi.fn() }))
vi.mock('../lib/mobile.js', async real => ({ ...(await real()), ...mobile }))
vi.mock('../lib/qr.js', () => ({ renderQrToCanvas: async () => 0 }))

import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { shareWorkoutSheet } from './ShareWorkout.jsx'

const w = { id: 'w1', d: '2026-09-15', start: 0, end: 3600000, name: 'Push', vol: 0, prs: [], entries: [] }
let root, host

const button = label => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === label)
const tap = async label => { await act(async () => { button(label).click() }) }
// Each turn of act() lets the pending effects and their state updates reach the page.
async function until(check) {
  for (let i = 0; i < 100 && !check(); i++) await act(() => new Promise(r => setTimeout(r, 10)))
  expect(check()).toBeTruthy()
}
async function open() {
  useStore.setState({ S: { ...structuredClone(DEF), workouts: [w] }, user: null })
  shareWorkoutSheet(w)
  const sheet = useUI.getState().sheets.at(-1)
  await act(async () => { root.render(sheet.render(() => {})) })
  // The picture is drawn after the pictures it is made of have loaded (or failed to).
  await until(() => host.querySelector('.share-card img'))
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  mobile.isAndroid.mockResolvedValue(true)
  mobile.shareToInstagram.mockResolvedValue()
  mobile.shareExportBlob.mockResolvedValue()
  const context = new Proxy({}, { get: (o, k) => (k === 'measureText' ? () => ({ width: 10 }) : k === 'createLinearGradient' || k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => {}), set: () => true })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(new Blob(['png'], { type: 'image/png' })))
  vi.stubGlobal('Path2D', class {})
  vi.stubGlobal('Image', class { set src(_) { queueMicrotask(() => this.onerror()) } })
  useUI.setState({ sheets: [] })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('sharing a workout from the Android app', () => {
  it('opens the story editor with the story picture', async () => {
    await open()
    await tap('Open in Instagram Stories')
    expect(mobile.shareToInstagram).toHaveBeenCalledWith(expect.any(Blob), 'olympus-workout-2026-09-15.png', { story: true })
    expect(mobile.shareExportBlob).not.toHaveBeenCalled()
  })

  it('opens the post editor once the post shape is chosen', async () => {
    await open()
    await tap('Post')
    await until(() => button('Post on Instagram')?.disabled === false)
    await tap('Post on Instagram')
    expect(mobile.shareToInstagram).toHaveBeenCalledWith(expect.any(Blob), expect.any(String), { story: false })
  })

  it('falls back to the share sheet when Instagram cannot be opened', async () => {
    mobile.shareToInstagram.mockRejectedValue(new Error('Instagram is not available'))
    await open()
    await tap('Open in Instagram Stories')
    expect(mobile.shareExportBlob).toHaveBeenCalledOnce()
  })

  it('keeps the share sheet one tap away for other apps', async () => {
    await open()
    await tap('Other apps')
    expect(mobile.shareToInstagram).not.toHaveBeenCalled()
    expect(mobile.shareExportBlob).toHaveBeenCalledOnce()
  })

  it('shows only Share where there is no Instagram hand-off (iPhone, web)', async () => {
    mobile.isAndroid.mockResolvedValue(false)
    await open()
    expect(button('Open in Instagram Stories')).toBeUndefined()
    expect(button('Share')).toBeDefined()
  })
})
