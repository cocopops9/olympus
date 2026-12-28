// Olympus: a cardio set is a duration and one measurement of the effort, either the speed (a
// treadmill's readout) or the distance covered (a run outdoors). distance = speed × time, so
// each gives the other.
//
//   speed  km/h, always stored (lib/speed.js): charts, levels, records and exports read it.
//   km     present only on a set logged by distance. It is what the athlete entered, and the
//          speed follows from it: when the duration changes, the distance stays.
//
// Imports nothing, so the Node-side code can use it through lib/history.js.

// Four decimals: a tenth of a metre, and at most 1.2 m of distance over a 24 hour set.
const round4 = n => Math.round(n * 1e4) / 1e4

export const loggedByDistance = set => Number.isFinite(set?.km)

/** The distance a set covers in km, entered or worked out from its speed and minutes. */
export const kmOf = set => (loggedByDistance(set) ? set.km
  : round4((Number(set?.speed) || 0) * (Number(set?.min) || 0) / 60))

/** The speed that covers `km` in `min` minutes; 0 while there is no duration to divide by. */
export const speedFor = (km, min) => (min > 0 ? round4((Number(km) || 0) * 60 / min) : 0)

/** `{ km }` of a set logged by distance, for a new row that copies its numbers. */
export const distanceFrom = set => (loggedByDistance(set) ? { km: set.km } : {})

/** The set logged by distance from now on. Its speed and duration do not change. */
export function logByDistance(set) {
  if (loggedByDistance(set)) return set
  // Worked out to 10 m: a speed given to 0.1 km/h does not fix the metres of a run.
  const next = { ...set, km: Math.round(kmOf(set) * 100) / 100 }
  // A distance worked out from a suggested speed is a suggestion too (lib/suggested.js).
  if (set.sug?.includes('speed')) next.sug = [...set.sug, 'km']
  return next
}

/** The set logged by speed from now on. Its speed and duration do not change. */
export function logBySpeed(set) {
  if (!loggedByDistance(set)) return set
  const { km, ...rest } = set
  return rest
}

/** The set with a new duration: the measurement it is logged by stays, the other follows. */
export const withMinutes = (set, min) => (loggedByDistance(set)
  ? { ...set, min, speed: speedFor(set.km, min) }
  : { ...set, min })

/** The set with an entered distance. */
export const withDistance = (set, km) => ({ ...set, km: Number(km) || 0, speed: speedFor(km, set.min) })
