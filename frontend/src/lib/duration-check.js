// Olympus: is the clock of the workout in progress believable for the work logged on it?
//
// A session logged after the training (the app opened in the changing room, every set ticked in
// two minutes) shows a clock of two minutes, which reads as a bug. A session left running reads
// as three hours for four sets. Neither is wrong code; the clock just was not running while the
// work was done. This estimates how long the logged work takes and flags a clock far outside it,
// so the workout header can offer to confirm the time or set the real one.
//
// The estimate, for the sets ticked so far, in the order they are on the screen:
//   work  of each set: a cardio row its minutes, a hold its seconds, a set of reps
//         SEC_PER_REP per rep (at least MIN_SET_SEC, the unrack and set-up), plus a drop
//         set's drops and a rest-pause set's short rests
//   rest  after each set: the rest the app would time for it (the exercise's own, a superset's
//         own, or the default rest timer: supersetFlow.js restSecFor), a warm-up its warm-up
//         rest; inside a superset round only SUPERSET_SWITCH_SEC to move to the next exercise.
//         The rest after the very last set is left out: the clock stops there.
// With the rest timer turned off, DEFAULT_REST_SEC stands in: nothing says the rests are zero.
//
// The bounds, applied to that estimate E (stated as assumptions, see the constants):
//   short  clock < SHORT_FRACTION * E, once E is at least MIN_EXPECTED_SEC
//   long   clock > LONG_FACTOR * E + LONG_SLACK_SEC
import { restSecFor } from './supersetFlow.js'
import { supersetUnits } from './history.js'
import { clustersOf, dropsOf, hasCompletedWork, isSideSet, isWarmupRow } from './workout-model.js'

// About 3 s a rep: a controlled rep at a 2-0-1 tempo. Assumption; the real tempo varies between
// roughly 2 and 6 s, so 3 s is near the fast end and keeps the estimate from overstating.
export const SEC_PER_REP = 3
// Unracking, bracing and setting up take time even for a set of one or two.
export const MIN_SET_SEC = 15
// Walking from one exercise of a superset to the next.
export const SUPERSET_SWITCH_SEC = 15
// A warm-up ramp set with no rest of its own: ramp sets are light and short.
export const WARMUP_REST_SEC = 60
// The app's own default rest timer (store/useStore.js), used when the timer is off.
export const DEFAULT_REST_SEC = 90
// Training at well under half the planned pace is far more likely a workout logged afterwards
// than one trained: 0.4 still lets every rest be cut by more than half without a flag.
export const SHORT_FRACTION = 0.4
// Below 5 minutes of expected work (two or three sets) the gap is too small to read as a bug,
// and a short clock there is as likely a real quick session.
export const MIN_EXPECTED_SEC = 5 * 60
// A real session can run long for reasons never logged: a cardio warm-up, mobility, talking,
// waiting for a rack. Three times the estimate plus 45 minutes covers those; past it, the clock
// was most likely left running.
export const LONG_FACTOR = 3
export const LONG_SLACK_SEC = 45 * 60

const pos = v => (Number(v) > 0 ? Number(v) : 0)

// The work time of one completed side (or a whole plain row), in seconds.
function rowWorkSec(row) {
  if (pos(row?.min)) return pos(row.min) * 60
  if (pos(row?.sec)) return pos(row.sec)
  let sec = Math.max(MIN_SET_SEC, pos(row?.r) * SEC_PER_REP)
  for (const drop of dropsOf(row)) sec += pos(drop?.r) * SEC_PER_REP + SUPERSET_SWITCH_SEC
  // A rest-pause row's own `r` is already the total of its bursts; only the short rests add.
  const bursts = clustersOf(row)
  bursts.slice(1).forEach(b => { sec += pos(b?.restSec) })
  return sec
}

/** Seconds of work in a completed set: both sides of a per-side set, each done side once. */
export function setWorkSec(set) {
  if (!hasCompletedWork(set)) return 0
  if (isSideSet(set)) return ['L', 'R'].reduce((n, k) => n + (set.sides[k]?.done ? rowWorkSec(set.sides[k]) : 0), 0)
  return rowWorkSec(set)
}

/**
 * How long the completed sets of `entries` take, in seconds, and how many sets that is.
 * `defaultRestSec` is S.restSec (0 is the rest timer turned off).
 */
export function expectedSessionSec(entries, defaultRestSec) {
  const list = Array.isArray(entries) ? entries : []
  const fallbackRest = pos(defaultRestSec) || DEFAULT_REST_SEC
  const gaps = []
  let work = 0
  let sets = 0
  for (const unit of supersetUnits(list)) {
    const unitRest = restSecFor(list, unit, fallbackRest)
    const doneOf = idx => (list[idx]?.sets || []).filter(hasCompletedWork)
    const rounds = Math.max(0, ...unit.map(idx => doneOf(idx).length))
    for (let r = 0; r < rounds; r++) {
      const members = unit.filter(idx => doneOf(idx)[r])
      members.forEach((idx, m) => {
        const set = doneOf(idx)[r]
        work += setWorkSec(set)
        sets++
        if (m < members.length - 1) { gaps.push(SUPERSET_SWITCH_SEC); return }
        const warm = unit.length === 1 && isWarmupRow(set)
        const ownWarm = pos(list[idx]?.target?.warmupRestSec)
        gaps.push(warm ? (ownWarm || Math.min(unitRest, WARMUP_REST_SEC)) : unitRest)
      })
    }
  }
  gaps.pop()
  return { sec: work + gaps.reduce((a, b) => a + b, 0), sets }
}

/**
 * The verdict on the clock of `active` at `elapsedMs`: 'ok', 'short' or 'long', with the
 * estimate behind it. A session logged into the past or a saved one being edited has no
 * running clock, and a clock the athlete has confirmed (active.clockOk) is theirs: both 'ok'.
 */
export function durationCheck(active, elapsedMs, defaultRestSec) {
  const { sec: expectedSec, sets } = expectedSessionSec(active?.entries, defaultRestSec)
  const elapsedSec = Math.max(0, Number(elapsedMs) || 0) / 1000
  const base = { expectedSec, elapsedSec, sets }
  if (!active || active.backfill || active.editingWorkoutId != null || active.clockOk || !sets) return { status: 'ok', ...base }
  if (expectedSec >= MIN_EXPECTED_SEC && elapsedSec < SHORT_FRACTION * expectedSec) return { status: 'short', ...base }
  if (elapsedSec > LONG_FACTOR * expectedSec + LONG_SLACK_SEC) return { status: 'long', ...base }
  return { status: 'ok', ...base }
}

/** The estimate as whole minutes for the sheet's stepper: never below 1. */
export const expectedMinutes = expectedSec => Math.max(1, Math.round(expectedSec / 60))
