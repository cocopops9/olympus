// @vitest-environment happy-dom
// The Stats page shows the statistics chosen in the picker (lib/stats-cards.js), in that order,
// and invites to the ones left out; with nothing chosen it opens on the short default set.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Stats from './Stats.jsx'
import { STATS_IDS } from '../lib/stats-cards.js'
import { useUI } from '../store/useUI.js'

const mocks = vi.hoisted(() => ({ S: null }))
vi.mock('../store/useStore.js', () => ({ useStore: Object.assign(selector => selector({ S: mocks.S }), { getState: () => ({ S: mocks.S, update: () => {} }) }) }))
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../sheets.jsx', () => ({ calendarSheet: () => {}, dayOverrideSheet: () => {}, workoutDetailSheet: () => {}, exerciseHistorySheet: () => {}, WorkoutRow: () => null }))
vi.mock('../components/LineChart.jsx', () => ({ default: () => null }))
vi.mock('../components/Heatmap.jsx', () => ({ default: () => null }))
vi.mock('../components/BodyMap.jsx', () => ({ default: () => null, BodyMapLegend: () => null }))
vi.mock('../components/BodyPager.jsx', () => ({ default: () => null }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const start = Date.now() - 86400000
const workout = { id: 'w1', d: new Date(start).toISOString().slice(0, 10), start, end: start + 3600000, name: 'Push',
  entries: [{ id: '0025', target: { id: '0025', sets: 1, reps: 5 }, sets: [{ w: 80, r: 5, done: true }] }] }
let root, host
afterEach(() => { act(() => root.unmount()); host.remove() })
function mount(extra) {
  mocks.S = { statsCardsSeen: STATS_IDS, body: 'male', effort: 'none', unit: 'kg', targetW: null, bodyweight: [], routines: [], exWeights: {}, workouts: [workout], ...extra }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<Stats />))
}
const headings = () => [...host.querySelectorAll('.card h2, h4.sec')].map(h => h.textContent.trim().split(' ·')[0])

describe('Stats: chosen cards', () => {
  it('nothing chosen: the default set, and the rest counted on the one picker button', () => {
    mount({ statsCards: null })
    expect(headings()).toContain('Exercise progress')
    expect(headings()).not.toContain('Progress photos')
    const pick = host.querySelectorAll('[data-tour="stats-pick"]')
    expect(pick.length).toBe(1)
    expect(pick[0].getAttribute('aria-label')).toMatch(/2 more statistics/)
    expect(pick[0].querySelector('.stats-pick-n').textContent).toBe('2')
  })
  it('controls above the cards are one row: the chapters and the picker, no Simple/Detailed switch', () => {
    mount({ statsCards: null })
    const nav = host.querySelector('.stats-chap')
    expect(nav.previousElementSibling).toBe(host.querySelector('.hdr'))
    expect(host.querySelector('.stats-mode')).toBe(null)
    expect([...host.querySelectorAll('.seg button')].map(b => b.textContent)).not.toContain('Detailed')
  })
  it('Recent workouts gives History its way in, so the header has no second one', () => {
    mount({ statsCards: ['recent'] })
    expect(host.querySelector('.hdr [aria-label="History"]')).toBe(null)
    act(() => root.unmount()); host.remove()
    mount({ statsCards: ['progress'] })
    expect(host.querySelector('.hdr [aria-label="History"]')).not.toBe(null)
  })
  it('a choice shows only those cards, in its order', () => {
    mount({ statsCards: ['recent', 'activity'] })
    expect(headings()).toEqual(['Recent workouts', 'Activity'])
    expect(host.querySelector('.stats-strip')).toBe(null)
  })
  it('every card chosen: no invitation', () => {
    mount({ statsCards: ['highlights', 'summary', 'activity', 'progress', 'distribution', 'muscles', 'weekly', 'effort', 'structural', 'photos', 'recent'] })
    expect(host.querySelector('.stats-pick-n')).toBe(null)
    expect(headings()).toContain('Progress photos')
  })
})

// Three chapters, one for each question a person comes to Stats with, so the page never stacks
// every card: only the chapter chosen is on screen, the others wait, mounted, behind their tab.
describe('Stats: chapters', () => {
  const all = ['highlights', 'summary', 'activity', 'progress', 'distribution', 'muscles', 'weekly', 'effort', 'structural', 'photos', 'recent']
  const tabs = () => [...host.querySelectorAll('[role=tab]')]
  const shown = () => [...host.querySelectorAll('[data-stats-chapter]')].filter(p => !p.hidden).map(p => p.dataset.statsChapter)
  const click = el => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

  it('three tabs, opening on the overview, each with its question', () => {
    mount({ statsCards: all })
    expect(tabs().map(b => b.textContent)).toEqual(['Overview', 'Progress', 'Muscles'])
    expect(shown()).toEqual(['overview'])
    expect(host.querySelector('.stats-chap-ask').textContent).toBe('How am I doing?')
  })
  it('a tab shows its chapter and says what it answers; the others are hidden, not gone', () => {
    mount({ statsCards: all })
    click(tabs()[2])
    expect(shown()).toEqual(['muscles'])
    expect(host.querySelector('.stats-chap-ask').textContent).toBe('What am I training?')
    expect(tabs()[2].getAttribute('aria-selected')).toBe('true')
    expect(host.querySelector('#stats-panel-progress').hidden).toBe(true)
    expect(host.querySelector('#stats-panel-progress h2')).not.toBe(null)
  })
  it('each card sits in its chapter, in the order chosen', () => {
    mount({ statsCards: ['recent', 'progress', 'activity', 'muscles'] })
    const names = id => [...host.querySelectorAll('#stats-panel-' + id + ' .card h2, #stats-panel-' + id + ' h4.sec')].map(h => h.textContent.trim().split(' ·')[0])
    expect(names('overview')).toEqual(['Recent workouts', 'Activity'])
    expect(names('progress')).toEqual(['Exercise progress'])
    expect(names('muscles')).toContain('Muscle balance')
  })
  it('a chapter with no card chosen has no tab; a single chapter needs no tabs', () => {
    mount({ statsCards: ['progress', 'effort'] })
    expect(tabs()).toEqual([])
    expect(shown()).toEqual(['progress'])
  })
  it('with the overview switched off, the page opens on the first chapter that has cards', () => {
    mount({ statsCards: ['progress', 'muscles'] })
    expect(tabs().map(b => b.textContent)).toEqual(['Progress', 'Muscles'])
    expect(shown()).toEqual(['progress'])
  })
})

// Simple (the default) or Detailed (S.statsDetail): Simple keeps one curve and says in a sentence
// what it did; Detailed has every view. Each card explains itself behind its ⓘ.
describe('Stats: simple and detailed', () => {
  const earlier = { ...workout, id: 'w0', start: start - 10 * 86400000, d: new Date(start - 10 * 86400000).toISOString().slice(0, 10),
    entries: [{ ...workout.entries[0], sets: [{ w: 70, r: 5, done: true }] }] }
  const metricButtons = () => [...host.querySelectorAll('.seg button')].map(b => b.textContent)

  it('opens on Simple: the highlights, one curve and what it did, in words', () => {
    mount({ statsCards: null, workouts: [earlier, workout] })
    expect(host.querySelector('[data-stats-detail]').dataset.statsDetail).toBe('simple')
    expect(headings()).toContain('Highlights')
    expect(metricButtons()).not.toContain('Est. 1RM')
    expect(host.querySelector('[data-trend]').textContent).toContain('Better by 10 kg')
  })
  it('Detailed brings every view back, without the sentence', () => {
    mount({ statsCards: null, statsDetail: 'detailed', workouts: [earlier, workout] })
    expect(metricButtons()).toEqual(expect.arrayContaining(['Top set', 'Est. 1RM']))
    expect(host.querySelector('[data-trend]')).toBe(null)
  })
  it('a card\'s ⓘ opens what it shows, with the method folded under it', () => {
    mount({ statsCards: ['progress'] })
    act(() => host.querySelector('#stats-progress .guide-info').click())
    const sheet = useUI.getState().sheets.at(-1)
    expect(sheet).toBeTruthy()
    act(() => useUI.getState().closeAll())
  })
})

// Simple keeps each card to one switch: Muscle balance reads the week (paged with its arrows) and
// the longer windows wait in Detailed; the distribution totals sit inside their card as one row.
describe('Stats: muscles chapter', () => {
  const ranges = () => [...host.querySelectorAll('#stats-panel-muscles .seg button')].map(b => b.textContent)
  it('Simple: one switch on Muscle balance, the week with arrows', () => {
    mount({ statsCards: ['muscles'] })
    expect(ranges()).toEqual(['Sets', 'Fatigue', 'Strength'])
    expect(host.querySelector('[data-weekly-volume-comparison]')).not.toBe(null)
  })
  it('Detailed: the windows come back', () => {
    mount({ statsCards: ['muscles'], statsDetail: 'detailed' })
    expect(ranges()).toEqual(expect.arrayContaining(['Week', '30d', '90d']))
  })
  it('distribution totals are one strip inside the radar card', () => {
    mount({ statsCards: ['distribution'] })
    const card = host.querySelector('.mdist')
    expect([...card.querySelectorAll('.mdist-cell .l')].map(l => l.textContent)).toEqual(['Workouts', 'Duration', 'Volume', 'Sets'])
    expect(host.querySelector('.mdist-tiles')).toBe(null)
  })
})
