import { describe, expect, it } from 'vitest'
import { CONFIRM_WORD_EN, confirmWordMatches, needsTypedConfirm, resetInventory } from './reset-confirm.js'

describe('resetInventory', () => {
  it('counts each kind of logged entry and their total', () => {
    const S = { workouts: [{}, {}, {}], routines: [{}], bodyweight: [{}, {}], customEx: [{}], exWeights: { a: 1 } }
    expect(resetInventory(S)).toEqual({ workouts: 3, routines: 1, bodyweight: 2, customEx: 1, total: 7 })
  })

  it('treats a missing or malformed list as empty', () => {
    expect(resetInventory({ workouts: null, routines: 'x' })).toEqual({ workouts: 0, routines: 0, bodyweight: 0, customEx: 0, total: 0 })
    expect(resetInventory(undefined).total).toBe(0)
  })
})

describe('needsTypedConfirm', () => {
  it('asks for the word only when there is something to lose', () => {
    expect(needsTypedConfirm({ total: 0 })).toBe(false)
    expect(needsTypedConfirm({ total: 1 })).toBe(true)
    expect(needsTypedConfirm(null)).toBe(false)
  })
})

describe('confirmWordMatches', () => {
  it('accepts the translated word whatever its case and surrounding spaces', () => {
    expect(confirmWordMatches('elimina', 'ELIMINA')).toBe(true)
    expect(confirmWordMatches('  Elimina ', 'ELIMINA')).toBe(true)
  })

  it('always accepts the English word too', () => {
    expect(confirmWordMatches('delete', 'ELIMINA')).toBe(true)
    expect(confirmWordMatches(CONFIRM_WORD_EN, '删除')).toBe(true)
  })

  it('accepts a word in another script typed in another Unicode form', () => {
    // "LÖSCHEN" with a combining diaeresis (what some keyboards send) against the precomposed one
    expect(confirmWordMatches('löschen', 'LÖSCHEN')).toBe(true)
    expect(confirmWordMatches('删除', '删除')).toBe(true)
    expect(confirmWordMatches('удалить', 'УДАЛИТЬ')).toBe(true)
  })

  it('does not depend on the device locale for Turkish i, nor on accents', () => {
    expect(confirmWordMatches('sil', 'SİL')).toBe(true)
    expect(confirmWordMatches('SIL', 'SİL')).toBe(true)
    expect(confirmWordMatches('usun', 'USUŃ')).toBe(true)
  })

  it('refuses nothing, a part of the word, or a different word', () => {
    expect(confirmWordMatches('', 'ELIMINA')).toBe(false)
    expect(confirmWordMatches('   ', 'ELIMINA')).toBe(false)
    expect(confirmWordMatches('ELIM', 'ELIMINA')).toBe(false)
    expect(confirmWordMatches('DELET', 'ELIMINA')).toBe(false)
    expect(confirmWordMatches('yes', 'ELIMINA')).toBe(false)
  })
})
