import { describe, expect, it } from 'vitest'
import { REST_END_LATE_MS, holdEndOnPage, restEndOnPage } from './rest-end.js'

const at = (o) => restEndOnPage({ seenLive: false, visible: false, lateMs: 0, mobile: true, ...o })

describe('the end of a rest, as the page reaches it', () => {
  it('rings an end watched live, in the app and on the web', () => {
    expect(at({ seenLive: true, visible: true }).play).toBe(true)
    expect(at({ seenLive: true, visible: true, mobile: false }).play).toBe(true)
  })

  it('in the app, rings an end caught up on screen while timely, and not after', () => {
    expect(at({ visible: true, lateMs: -400 }).play).toBe(true)   // the tick rounds: up to half a second early
    expect(at({ visible: true, lateMs: REST_END_LATE_MS }).play).toBe(true)
    expect(at({ visible: true, lateMs: REST_END_LATE_MS + 1 }).play).toBe(false)
  })

  it('on the web, keeps catching up in silence (the server push announced it)', () => {
    expect(at({ visible: true, lateMs: 1000, mobile: false })).toEqual({ play: false, disarm: false })
  })

  it('never rings while hidden: the native alarm is the one that does', () => {
    expect(at({ visible: false, lateMs: 0 })).toEqual({ play: false, disarm: false })
  })

  it('calls the alarm off for any end reached on screen, so a late one cannot ring mid-set', () => {
    expect(at({ visible: true, lateMs: 0 }).disarm).toBe(true)
    expect(at({ visible: true, lateMs: 600_000 }).disarm).toBe(true)
    expect(at({ visible: false, lateMs: 600_000 }).disarm).toBe(false)
  })

  it('uses the same lateness limit as the Android side', async () => {
    const { readFileSync } = await import('node:fs')
    const java = readFileSync(new URL('../../android/app/src/main/java/app/olympus/gym/RestEndPolicy.java', import.meta.url), 'utf8')
    const ms = Number(java.match(/LATE_MS = ([\d_]+);/)[1].replace(/_/g, ''))
    expect(ms).toBe(REST_END_LATE_MS)
  })
})

const hold = (o) => holdEndOnPage({ seenLive: false, visible: false, lateMs: 0, mobile: true, ...o })

describe('the end of a hold, as the page reaches it', () => {
  it('decides playing and disarming exactly as for a rest', () => {
    for (const seenLive of [false, true]) for (const visible of [false, true]) for (const mobile of [false, true])
      for (const lateMs of [-400, 0, REST_END_LATE_MS, REST_END_LATE_MS + 1, 600_000]) {
        if (seenLive && !visible) continue   // seen live means on screen
        const r = restEndOnPage({ seenLive, visible, lateMs, mobile })
        const h = holdEndOnPage({ seenLive, visible, lateMs, mobile })
        expect({ play: h.play, disarm: h.disarm }).toEqual(r)
      }
  })

  it('in the app, hands a timely hidden end to the native side, whose alarm the next rest replaces', () => {
    expect(hold({ lateMs: -400 }).handOver).toBe(true)
    expect(hold({ lateMs: REST_END_LATE_MS }).handOver).toBe(true)
    expect(hold({ lateMs: REST_END_LATE_MS + 1 }).handOver).toBe(false)   // late reads as random
  })

  it('hands nothing over on screen (the page rings it) or on the web (no native side)', () => {
    expect(hold({ visible: true }).handOver).toBe(false)
    expect(hold({ visible: true, seenLive: true }).handOver).toBe(false)
    expect(hold({ mobile: false }).handOver).toBe(false)
  })
})
