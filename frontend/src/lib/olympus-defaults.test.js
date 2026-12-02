// Settings whose default changed after profiles had saved the old one (lib/olympus-defaults.js).
import { describe, expect, it } from 'vitest'
import { applyOlympusDefaults, needsDefaults } from './olympus-defaults.js'

describe('Olympus defaults', () => {
  it('turns the pre-workout weigh-in off and the old green, through gold, into cobalt, once', () => {
    const s = { accent: 'lime', weighIn: true }
    expect(needsDefaults(s)).toBe(true)
    applyOlympusDefaults(s)
    expect(s).toMatchObject({ accent: 'cobalt', accentGold: true, accentCobalt: true, weighIn: false, weighInQuiet: true })
    expect(needsDefaults(s)).toBe(false)
  })
  it('keeps what was chosen afterwards', () => {
    const s = applyOlympusDefaults({ accent: 'lime', weighIn: true })
    s.weighIn = true; s.accent = 'lime'
    expect(needsDefaults(s)).toBe(false)
    expect(applyOlympusDefaults(s)).toMatchObject({ weighIn: true, accent: 'lime' })
  })
  // Telos: a profile that already went green → gold still needs the gold → cobalt move.
  it('moves a gold profile to cobalt once, and keeps a gold picked afterwards', () => {
    const s = { accent: 'gold', accentGold: true, weighInQuiet: true }
    expect(needsDefaults(s)).toBe(true)
    applyOlympusDefaults(s)
    expect(s).toMatchObject({ accent: 'cobalt', accentCobalt: true })
    s.accent = 'gold'
    expect(needsDefaults(s)).toBe(false)
  })
})
