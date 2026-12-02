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
