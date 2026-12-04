// Where a tap on a Telos home-screen widget lands (lib/widget-sync.js), and that the web build
// leaves the native bridge alone.
import { describe, expect, it } from 'vitest'
import { widgetRoute, widgetsSupported, pushWidgets, pinWidget } from './widget-sync.js'

describe('widget taps', () => {
  it('open the screen behind each widget', () => {
    expect(widgetRoute('today')).toEqual({ path: '/home' })
    expect(widgetRoute('plan')).toEqual({ path: '/plan' })
    expect(widgetRoute('progress')).toEqual({ path: '/stats' })
    expect(widgetRoute('muscles')).toEqual({ path: '/muscles' })
    expect(widgetRoute('body')).toEqual({ path: '/body' })
    expect(widgetRoute('workout')).toEqual({ path: '/workout' })
    expect(widgetRoute('history')).toEqual({ path: '/history' })
  })

  it('start a session or a weigh-in as actions, not routes', () => {
    expect(widgetRoute('start')).toEqual({ action: 'start' })
    expect(widgetRoute('weigh')).toEqual({ action: 'weigh' })
  })

  it('land on Today for anything unknown', () => {
    expect(widgetRoute('nope')).toEqual({ path: '/home' })
    expect(widgetRoute(undefined)).toEqual({ path: '/home' })
  })
})

describe('off the Android app', () => {
  it('has no widgets and does nothing', async () => {
    expect(await widgetsSupported()).toBe(false)
    expect(await pushWidgets({ workouts: [] })).toBe(false)
    expect(await pinWidget('today')).toBe(false)
  })
})
