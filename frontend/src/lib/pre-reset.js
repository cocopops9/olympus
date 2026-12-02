// The copy of a profile the server keeps from before its last "Reset everything"
// (GET /api/data/prereset, api/sync-stamps.js preResetCopy). Settings > Data offers to bring it
// back while it holds something this device's profile does not.

const idsOf = xs => new Set((Array.isArray(xs) ? xs : []).filter(x => x && typeof x === 'object' && x.id != null).map(x => String(x.id)))

/**
 * How many of the kept copy's workouts and routines `S` lacks, matched by id: the reset deleted
 * them and nothing has brought them back. Zero of both once the copy was put back (or every entry
 * came back another way, such as a re-import, whose ids are the same), and then nothing is offered.
 */
export function missingFromCopy(S, copy) {
  const kept = copy && typeof copy === 'object' ? copy.state : null
  if (!kept || typeof kept !== 'object') return { workouts: 0, routines: 0 }
  const count = f => {
    const have = idsOf(S?.[f])
    return (Array.isArray(kept[f]) ? kept[f] : []).filter(x => x && typeof x === 'object' && x.id != null && !have.has(String(x.id))).length
  }
  return { workouts: count('workouts'), routines: count('routines') }
}

/** Whether the copy is still worth offering: it holds a workout or a routine `S` lacks. */
export const preResetOffered = (S, copy) => {
  const m = missingFromCopy(S, copy)
  return m.workouts + m.routines > 0
}
