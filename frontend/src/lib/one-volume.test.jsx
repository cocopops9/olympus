// @vitest-environment happy-dom
// Bug audit 2026-12-21, finding 7: a workout has one volume, whichever screen shows it. The saved
// number (`w.vol`) can predate the bar or the body weight, or be missing (an assistant's log), so
// every reader works it out from the sets. Wrong if any of them shows the saved 1 below, or NaN.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { volumeOfWorkout } from './history.js'
import { muscleDistribution } from './muscle-distribution.js'
import { summaryFor } from './auto-post.js'
import { medalsOf, allMedals } from './medals.js'

const NOW = Date.parse('2026-06-10T12:00:00')
const workout = { id: 'a', d: '2026-06-09', start: NOW - 86400000, end: NOW - 82800000, name: 'Push', prs: [], entries: [{ id: '0025', bar: 20, sets: [{ w: 80, r: 20, done: true }] }] }
const S = vol => ({ unit: 'kg', barLog: 'plates', bodyweight: [], routines: [], exWeights: {}, workouts: [{ ...workout, ...(vol == null ? {} : { vol }) }] })

describe.each([['stale', 1], ['missing', null]])('a %s saved volume', (_, vol) => {
  const s = S(vol), w = s.workouts[0]
  it('is not what any reader shows', () => {
    expect(volumeOfWorkout(w, s)).toBe(2000)
    expect(muscleDistribution(s.workouts, 30, NOW, s).current.totals.volume).toBe(2000)
    expect(summaryFor(w, s).vol).toBe(2000)
    expect(allMedals(medalsOf(s, {}, NOW)).find(m => m.id === 'vol-session:1000')?.earned).toBe(true)
  })
})

it('no screen reads the saved volume of a workout itself', () => {
  const root = join(import.meta.dirname, '..')
  const files = dir => readdirSync(dir).flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.jsx$/.test(f) && !/\.test\./.test(f) ? [p] : [] })
  // Admin shows another profile's history, for which the server sends no profile to work it out with.
  const readers = files(root).filter(p => !p.endsWith('Admin.jsx') && /fmtVol\(w\.vol|\(w\.vol \|\| 0\)/.test(readFileSync(p, 'utf8')))
  expect(readers).toEqual([])
})
