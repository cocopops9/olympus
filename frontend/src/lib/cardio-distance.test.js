import { describe, expect, it } from 'vitest'
import { distanceFrom, kmOf, logByDistance, logBySpeed, speedFor, withDistance, withMinutes } from './cardio-distance.js'
import { buildSets, setLabel } from './history.js'
import { refillUndone } from './gym-refill.js'
import { startStopwatch, stopStopwatch } from './stopwatch.js'
import { fromDistance, toDistance } from './speed.js'

const BIKE = '2138'   // stationary bike, cardio
const planned = { min: 20, speed: 8, done: false }

describe('a cardio set logged by distance', () => {
  it('works the speed out of the distance and the minutes', () => {
    expect(withDistance({ min: 30, speed: 8 }, 5)).toEqual({ min: 30, km: 5, speed: 10 })
  })

  it('gives the same set whichever of distance and time is typed first', () => {
    const distanceFirst = withMinutes(withDistance(logByDistance(planned), 5), 28)
    const timeFirst = withDistance(withMinutes(logByDistance(planned), 28), 5)
    expect(distanceFirst).toEqual(timeFirst)
    expect(distanceFirst).toMatchObject({ min: 28, km: 5, speed: 10.7143 })
  })

  it('waits for a duration before it has a speed', () => {
    const noTime = withDistance({ min: 0, speed: 0 }, 5)
    expect(noTime.speed).toBe(0)
    expect(withMinutes(noTime, 25)).toMatchObject({ km: 5, speed: 12 })
  })

  it('keeps the speed when the minutes of a set logged by speed change', () => {
    expect(withMinutes(planned, 45)).toEqual({ min: 45, speed: 8, done: false })
  })

  it('switches there and back without moving the speed or the minutes', () => {
    const set = { min: 20, speed: 9.66, done: false }
    expect(logByDistance(set).km).toBe(3.22)
    expect(logByDistance({ min: 10, speed: 13.7 }).km).toBe(2.28)
    expect(logBySpeed(logByDistance(set))).toEqual(set)
  })

  it('marks a distance worked out from a suggested speed as suggested', () => {
    expect(logByDistance({ ...planned, sug: ['min', 'speed'] }).sug).toEqual(['min', 'speed', 'km'])
  })

  it('takes the duration of a stopwatch and keeps the distance', () => {
    const running = startStopwatch(withDistance(planned, 5), 1000)
    expect(stopStopwatch(running, 1000 + 25 * 60000)).toMatchObject({ min: 25, km: 5, speed: 12 })
  })

  it('reads in miles and stores km', () => {
    expect(fromDistance(3.1, 'mph')).toBe(4.98897)
    expect(toDistance(fromDistance(3.107, 'mph'), 'mph')).toBe(3.107)
    expect(toDistance(21.0975, 'kmh')).toBe(21.098)
    expect(speedFor(kmOf({ min: 30, speed: 10 }), 30)).toBe(10)
    expect(distanceFrom(planned)).toEqual({})
  })
})

describe('a distance through the rest of the app', () => {
  const run = { min: 28, km: 5, speed: 10.7143, done: true }

  it('is on the history line, in the unit of the profile', () => {
    expect(setLabel(BIKE, run, null, 'kmh')).toContain('· 5 km')
    expect(setLabel(BIKE, run, null, 'mph')).toContain('· 3.11 mi')
    expect(setLabel(BIKE, { min: 28, speed: 10 }, null, 'kmh')).not.toContain(' km ·')
  })

  it('opens the next session by distance', () => {
    const past = { workouts: [{ id: 'w', d: '2026-12-01', start: 1, end: 2, entries: [{ id: BIKE, sets: [run] }] }], exWeights: {} }
    const [row] = buildSets(past, { id: BIKE, sets: 1, min: 20, speed: 8 }, { preferLast: true })
    expect(row).toMatchObject({ min: 28, km: 5, speed: 10.7143, done: false })
  })

  it('stays consistent when the gym changes', () => {
    const [row] = refillUndone([{ min: 28, km: 5, speed: 10.7143, done: false }], [{ min: 30, speed: 8, done: false }])
    expect(row).toMatchObject({ min: 30, speed: 8, km: 4 })
  })
})
