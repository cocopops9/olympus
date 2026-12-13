// @vitest-environment happy-dom
// The end of a hold (a timed set: a plank, a run's segment) in the Android app. Its end was the
// page's alone, and with the screen off or the app away the WebView does not run, so the end rang
// nothing ("the end sound does not play in the background"). It is booked now with the rest's
// native alarm, without the rest's buttons, and that booking must survive what the hold's own end
// sets off and go when the hold stops early. The native side is mocked at lib/rest-alert.js.
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'

vi.mock('../lib/mobile.js', async importOriginal => ({ ...(await importOriginal()), MOBILE: true }))
vi.mock('../lib/rest-alert.js', () => ({
  armRestAlert: vi.fn(() => Promise.resolve(true)),
  holdRestAlert: vi.fn(),
  disarmRestAlert: vi.fn(),
  bindNativeRest: vi.fn(),
  toneNative: vi.fn(() => Promise.resolve(true)),
}))
vi.mock('../lib/sound.js', () => ({ beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({ ok: true })) }))

import { useUI } from './useUI.js'
import { useStore } from './useStore.js'
import { armRestAlert, disarmRestAlert, toneNative } from '../lib/rest-alert.js'
import { alertBuzz } from '../lib/sound.js'

const hide = hidden => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' })
  document.dispatchEvent(new Event('visibilitychange'))
}

let originalSettings
beforeEach(() => {
  vi.useFakeTimers()
  originalSettings = useStore.getState().S
  useStore.setState({ S: { ...originalSettings, sound: true, timerFlash: false, timedSetOvertime: false }, user: null })
  useUI.setState({ timer: null, work: null, timerFlashId: 0 })
  for (const f of [armRestAlert, disarmRestAlert, toneNative, alertBuzz]) f.mockClear()
  hide(false)
})
afterEach(() => {
  useUI.getState().stopWork()
  useUI.getState().stopRest()
  useStore.setState({ S: originalSettings, user: null })
  hide(false)
  vi.useRealTimers()
})

describe('the end of a hold in the app', () => {
  it('books the native alarm when the hold starts, at its end and without the rest buttons', () => {
    useUI.getState().startWork(60, 'Plank', () => {})
    const endsAt = useUI.getState().work.endsAt
    expect(armRestAlert).toHaveBeenLastCalledWith(endsAt, expect.objectContaining({ totalSec: 60, controls: false, countdownTitle: 'Plank', sound: true }))
  })

  it('leaves the alarm armed when the end comes with the app hidden, and asks the native side for the tone', () => {
    const done = vi.fn()
    useUI.getState().startWork(30, 'Plank', done)
    const endsAt = useUI.getState().work.endsAt
    hide(true)
    disarmRestAlert.mockClear()
    vi.advanceTimersByTime(30_000)
    expect(done).toHaveBeenCalledWith(30, { chimed: false })
    expect(disarmRestAlert).not.toHaveBeenCalled()
    // Rings once: the native side claims this end, so its alarm, if first, keeps it quiet.
    expect(toneNative).toHaveBeenCalledWith(expect.any(String), endsAt)
    expect(alertBuzz).not.toHaveBeenCalled()
  })

  it('a rest the hidden end starts books the alarm again for itself', () => {
    useUI.getState().startWork(30, 'Plank', () => useUI.getState().startRest(90))
    hide(true)
    vi.advanceTimersByTime(30_000)
    expect(useUI.getState().timer?.total).toBe(90)
    expect(armRestAlert).toHaveBeenLastCalledWith(useUI.getState().timer.endsAt, expect.objectContaining({ totalSec: 90 }))
    expect(armRestAlert.mock.calls.at(-1)[1].controls).not.toBe(false)
  })

  it('on screen, the page rings the end through the native side and calls the alarm off', () => {
    const done = vi.fn()
    useUI.getState().startWork(30, 'Plank', done)
    const endsAt = useUI.getState().work.endsAt
    vi.advanceTimersByTime(30_000)
    expect(disarmRestAlert).toHaveBeenCalled()
    expect(toneNative).toHaveBeenCalledWith(expect.any(String), endsAt)
    expect(alertBuzz).toHaveBeenCalled()
    expect(done).toHaveBeenCalledWith(30, { chimed: true })
  })

  it('calls the alarm off when the hold stops early', () => {
    useUI.getState().startWork(60, 'Plank', () => {})
    disarmRestAlert.mockClear()
    vi.advanceTimersByTime(10_000)
    useUI.getState().finishWorkEarly()
    expect(disarmRestAlert).toHaveBeenCalledTimes(1)
  })

  it('a stray stopRest while a hold runs leaves the hold alarm alone', () => {
    useUI.getState().startWork(60, 'Plank', () => {})
    disarmRestAlert.mockClear()
    useUI.getState().stopRest()
    expect(disarmRestAlert).not.toHaveBeenCalled()
  })

  it('a rest displacing the hold takes its alarm down before booking its own', () => {
    useUI.getState().startWork(60, 'Plank', () => {})
    disarmRestAlert.mockClear(); armRestAlert.mockClear()
    useUI.getState().startRest(90)
    expect(disarmRestAlert).toHaveBeenCalled()
    expect(disarmRestAlert.mock.invocationCallOrder.at(-1)).toBeLessThan(armRestAlert.mock.invocationCallOrder[0])
  })
})
