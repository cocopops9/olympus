// Which side of the body a muscle can be seen on, for the one-view-at-a-time map of the muscle
// picker (components/BodyPager.jsx). Read from the geometry itself rather than kept as a list, so a
// redrawn figure cannot disagree with it: a muscle is on a side when that side draws a path for it.

export const FRONT = 0
export const BACK = 1

/** The sides (FRONT, BACK) that draw `slug` in the figure `g` ({ front, back } from body-paths). */
export function sidesOf(g, slug) {
  if (!g || !slug) return []
  return [g.front, g.back].flatMap((view, side) => ((view?.p?.[slug] || []).length ? [side] : []))
}

/**
 * The side to show once `slug` is chosen while `current` is showing: unchanged when the muscle
 * can be seen from there (the deltoids from either side), else the side that draws it, so a
 * hamstring picked from the chips turns the body round instead of selecting something hidden.
 */
export function sideFor(g, slug, current) {
  const sides = sidesOf(g, slug)
  if (!sides.length || sides.includes(current)) return current
  return sides[0]
}

// The turn that follows the finger (components/BodyPager.jsx). The body is treated as a cylinder
// about as wide as the figure's torso: a finger moving dx px over its surface turns it by dx / r
// radians, so the muscle under the finger stays roughly under it, which is what makes a drag read
// as turning the body rather than flipping a card. The angle is continuous (a drag can go on round)
// and comes to rest on a multiple of 180: even multiples show the front, odd ones the back.

/** Radius of the turning cylinder, in px, for a stage `width` px wide (the torso is ~0.6 of it). */
export const turnRadius = width => Math.max(60, width * 0.3)

/** Degrees the body turns for a horizontal drag of `dx` px on a stage `width` px wide. */
export const dragDegrees = (dx, width) => (dx / turnRadius(width)) * (180 / Math.PI)

/** The side (FRONT, BACK) an angle at rest shows. */
export const sideOfAngle = angle => (((Math.round(angle / 180) % 2) + 2) % 2 === 0 ? FRONT : BACK)

// How far ahead a release is projected along its speed (ms): a flick carries the turn on, the way a
// thrown object keeps moving (iOS and Material both settle a fling on its projected end point). The
// carry is capped at a quarter turn, so a flick never spins past more than one more side.
const PROJECT_MS = 160
const MAX_CARRY = 90

/** Where a released turn comes to rest: the multiple of 180 nearest its projected end. */
export function restAngle(angle, degPerMs = 0) {
  const carry = Math.max(-MAX_CARRY, Math.min(MAX_CARRY, degPerMs * PROJECT_MS))
  return Math.round((angle + carry) / 180) * 180
}

// Within this many degrees of a multiple of 180 the body counts as at rest, and the flat drawing
// shows instead of the turning solid (components/BodyPager.jsx): under a pixel of turn at the edge of
// a 300 px wide figure (150 px * sin 0.25 deg = 0.65 px), so the swap does not show.
export const REST_EPS = 0.25

/** Whether the body drawn at `angle` degrees is at rest (front or back squarely facing the viewer). */
export const atRest = angle => Math.abs(angle - Math.round(angle / 180) * 180) < REST_EPS

/** The rest angle nearest `from` that shows `side`, so a tap on Front | Back turns the short way. */
export function angleForSide(from, side) {
  const base = Math.round(from / 180) * 180
  if (sideOfAngle(base) === side) return base
  return from >= base ? base + 180 : base - 180
}

// The finger that shows the turn (components/BodyPager.jsx). It plays on the first few times the
// picker opens and stops for good once the person has turned the body by hand: by then the gesture
// is learned, and a hint that keeps playing is noise. Counted in S.hints, so it is per person.
export const HINT_OPENS = 3

/** Whether the finger hint should play on this open, from the synced S.hints. */
export const turnHintDue = hints => !hints?.bodyTurned && (hints?.bodyTurnHints || 0) < HINT_OPENS

/** S.hints after the hint has played once more. */
export const withTurnHintShown = hints => ({ ...(hints || {}), bodyTurnHints: (hints?.bodyTurnHints || 0) + 1 })

/** S.hints once the person has turned the body by hand. */
export const withBodyTurned = hints => ({ ...(hints || {}), bodyTurned: true })
