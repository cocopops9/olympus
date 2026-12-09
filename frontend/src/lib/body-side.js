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

// The body's volume (components/BodyPager.jsx). Turning a flat drawing shows a sheet of paper going
// edge-on, so the figure is wrapped round solids instead: each side is cut into vertical strips laid
// round half an ellipse, the front over the near half and the back over the far half. There are
// three solids, not one: the trunk (head, torso, legs) and an arm either side, all centred on the
// same axis; one ellipse round the whole arm span turned the hands into the body's sides, so seen
// side-on there was a hand at each end and nothing in between. Seen from the front the strips line
// up exactly with the flat drawing (each is stretched along the curve by as much as the curve
// foreshortens it), so the resting figure and where a finger lands do not change.
// Lengths are fractions of the drawing's width (hands included); angles are degrees about the
// vertical axis with rotateY's sign, so a strip's angle is also the direction its surface faces.

/**
 * Left to right: where each solid ends on the drawing, its half-depth and how many strips it gets.
 * The trunk spans the shoulders (0.32 to 0.68) and is 0.67 as deep as it is wide, about a chest's
 * proportion; the arms are shallow, about as deep as an arm is thick.
 */
export const BODY_SECTIONS = [
  { to: 0.32, depth: 0.05, strips: 5 },
  { to: 0.68, depth: 0.12, strips: 9 },
  { to: 1, depth: 0.05, strips: 5 },
]
/** The body's half-depth: it turns about a vertical axis this far behind the front of the chest. */
export const BODY_DEPTH = Math.max(...BODY_SECTIONS.map(section => section.depth))

/**
 * The strips of one side, left to right: `left` and `width` on the flat drawing, `z` of the
 * strip's left edge (0 at the front of the chest), `angle` it is turned by, and `stretch`, the
 * factor that makes it span the curve.
 */
export function bodyStrips(sections = BODY_SECTIONS) {
  const axis = Math.max(...sections.map(section => section.depth))
  let from = 0
  return sections.flatMap(({ to, depth, strips }) => {
    const centre = (from + to) / 2
    const half = (to - from) / 2
    const zAt = x => depth * Math.sqrt(Math.max(0, 1 - ((x - centre) / half) ** 2)) - axis
    const width = (to - from) / strips
    const start = from
    from = to
    return Array.from({ length: strips }, (_, k) => {
      const left = start + k * width
      const dz = zAt(left + width) - zAt(left)
      return {
        left,
        width,
        z: zAt(left),
        angle: Math.atan2(-dz, width) * 180 / Math.PI,
        stretch: Math.hypot(width, dz) / width,
      }
    })
  })
}

// One light from the viewer's upper left (the same side the muscles' relief is lit from), so the
// side of the body turning away darkens and the side turning towards it brightens as it turns.
const LIGHT = -30

/** Brightness of a surface facing `facing` degrees (0: the viewer), about 1 when facing the viewer. */
export function bodyLight(facing) {
  const lit = Math.cos((facing - LIGHT) * Math.PI / 180)
  return 0.6 + 0.46 * Math.max(0, lit)
}
