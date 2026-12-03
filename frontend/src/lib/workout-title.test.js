// The title an unnamed workout gets (lib/workout-title.js): the muscles trained and the emoji
// of what that training was, never random.
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import { autoTitle, titleWorkout, isUntitled, cardioKind, EMOJI, sessionName, isAutoNamed, nameFinishedWorkout } from './workout-title.js'

const sets = n => Array.from({ length: n }, () => ({ w: 40, r: 10, done: true }))
const w = (id, list) => ({ id, name: 'Freestyle', entries: list.map(([ex, n]) => ({ id: ex, sets: sets(n) })) })
const BENCH = '0025', PUSHDOWN = '0201', RAISE = '0334', RUN = '0685', HAM_STRETCH = '0789', CHILD = '0945', SQUAT = '0043'

describe('workout titles', () => {
  it('knows which names are no title', () => {
    expect(isUntitled('')).toBe(true)
    expect(isUntitled('  ')).toBe(true)
    expect(isUntitled('Freestyle')).toBe(true)
    expect(isUntitled('Push day')).toBe(false)
  })

  it('a push workout: the muscles, the weightlifter for the chest and the biceps for the arms', () => {
    const title = autoTitle(w('a1', [[BENCH, 4], [PUSHDOWN, 3]]))
    expect(title).toMatch(/Chest/)
    expect(title).toMatch(/Triceps/)
    expect(title).toContain(EMOJI.lift)
    expect(title).toContain(EMOJI.arms)
  })

  it('shoulders get the weightlifter, legs the leg', () => {
    expect(autoTitle(w('s1', [[RAISE, 4]]))).toBe('Shoulders ' + EMOJI.lift)
    expect(autoTitle(w('l1', [[SQUAT, 5]]))).toContain(EMOJI.legs)
  })

  it('is never random: two workouts of the same exercises get the same title', () => {
    expect(autoTitle(w('one', [[BENCH, 4], [RAISE, 4]]))).toBe(autoTitle(w('two', [[BENCH, 4], [RAISE, 4]])))
  })

  it('cardio by its activity, and stretching', () => {
    expect(autoTitle(w('c', [[RUN, 1]]))).toBe('Cardio ' + EMOJI.run)
    expect(autoTitle(w('m', [[BENCH, 4], [RUN, 1]]))).toContain(EMOJI.run)
    expect(autoTitle(w('m', [[BENCH, 4], [RUN, 1]]))).not.toMatch(/Quads/)
    expect(autoTitle(w('st', [[HAM_STRETCH, 2], [CHILD, 2]]))).toBe('Stretching ' + EMOJI.stretch)
  })

  it('tells the cardio activities apart', () => {
    const kind = n => cardioKind({ n })
    expect(kind('run on treadmill')).toBe('run')
    expect(kind('walking on treadmill')).toBe('walk')
    expect(kind('stationary bike run v. 3')).toBe('bike')
    expect(kind('rowing (with rowing machine)')).toBe('row')
    expect(kind('swimming crawl style')).toBe('swim')
    expect(kind('burpee')).toBe('jump')
    expect(kind('boxer shuffle')).toBe('box')
  })

  it('keeps a name somebody gave, and a workout it cannot read', () => {
    expect(titleWorkout({ ...w('n', [[BENCH, 3]]), name: 'Push day' }).name).toBe('Push day')
    expect(titleWorkout({ id: 'x', name: 'Freestyle', entries: [{ id: 'nope', sets: sets(2) }] }).name).toBe('Freestyle')
    expect(titleWorkout(w('t', [[BENCH, 3]])).name).toMatch(/^Chest /)
  })

  it('keeps the source plain ASCII: the emoji are escapes', () => {
    const src = fs.readFileSync(new URL('./workout-title.js', import.meta.url), 'utf8')
    expect(/[^\x00-\x7f]/.test(src)).toBe(false)
  })

  // The name a running session shows (#auto-name): the title its post would get, following the
  // exercises until somebody names it.
  describe('session names', () => {
    const todo = n => Array.from({ length: n }, () => ({ w: 40, r: 10, done: false }))
    const live = (list, extra = {}) => ({ id: 'a', name: 'Freestyle', routineIds: [], entries: list.map(([ex, n]) => ({ id: ex, sets: todo(n) })), ...extra })

    it('an empty freestyle session is "Freestyle" until it holds an exercise', () => {
      expect(sessionName(live([]))).toBe('Freestyle')
    })

    it('names a session after what it holds before a set is done, and follows adds and removals', () => {
      const a = live([[BENCH, 4]])
      expect(sessionName(a)).toBe(autoTitle(w('x', [[BENCH, 4]])))
      a.entries.push({ id: SQUAT, sets: todo(5) })
      expect(sessionName(a)).toBe(autoTitle(w('x', [[BENCH, 4], [SQUAT, 5]])))
      a.entries.shift()
      expect(sessionName(a)).toBe(autoTitle(w('x', [[SQUAT, 5]])))
      expect(sessionName(a)).toContain(EMOJI.legs)
    })

    it('does not count warm-up rows, as the finished title does not', () => {
      const a = live([[RAISE, 2]])
      a.entries.push({ id: SQUAT, sets: [{ w: 20, r: 5, warmup: true }] })
      expect(sessionName(a)).toBe('Shoulders ' + EMOJI.lift)
    })

    it('keeps a routine name and a rename', () => {
      expect(sessionName(live([[BENCH, 3]], { name: 'Push day', routineIds: ['r'] }))).toBe('Push day')
      expect(sessionName(live([[BENCH, 3]], { name: 'Mine', customName: true }))).toBe('Mine')
      // Renamed to the very word the default is: still the person's own.
      expect(sessionName(live([[BENCH, 3]], { name: 'Freestyle', customName: true }))).toBe('Freestyle')
      expect(isAutoNamed(live([], { name: 'Old title', autoName: true, customName: true }))).toBe(false)
    })

    it('a saved title worked out from the exercises keeps following them', () => {
      const a = live([[SQUAT, 3]], { name: 'Chest ' + EMOJI.lift, autoName: true })
      expect(sessionName(a)).toContain(EMOJI.legs)
    })
  })

  describe('naming the finished workout', () => {
    it('gives an auto-named session the title of what was done, and marks it', () => {
      const done = w('f', [[BENCH, 3]])
      nameFinishedWorkout(done, { name: 'Freestyle' })
      expect(done.name).toMatch(/^Chest /)
      expect(done.autoName).toBe(true)
    })

    it('leaves a named session its name, unmarked', () => {
      const routine = { ...w('r', [[BENCH, 3]]), name: 'Push day', autoName: true }
      nameFinishedWorkout(routine, { name: 'Push day' })
      expect(routine.name).toBe('Push day')
      expect(routine).not.toHaveProperty('autoName')
      const renamed = w('n', [[BENCH, 3]])
      renamed.name = 'Freestyle'
      nameFinishedWorkout(renamed, { name: 'Freestyle', customName: true })
      expect(renamed.name).toBe('Freestyle')
    })

    it('a session whose exercises name nothing stays "Freestyle", and a stale title goes', () => {
      const unknown = { id: 'u', name: 'Chest ' + EMOJI.lift, entries: [{ id: 'nope', sets: sets(2) }] }
      nameFinishedWorkout(unknown, { name: unknown.name, autoName: true })
      expect(unknown.name).toBe('Freestyle')
      expect(unknown).not.toHaveProperty('autoName')
    })

    it('the live name and the finished one agree once every set is done', () => {
      const a = { id: 'a', name: 'Freestyle', entries: [{ id: BENCH, sets: sets(4) }, { id: PUSHDOWN, sets: sets(3) }] }
      const finished = nameFinishedWorkout(structuredClone(a), a)
      expect(finished.name).toBe(sessionName(a))
    })
  })
})
