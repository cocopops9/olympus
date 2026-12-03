// Olympus: a post is a logged workout published to the feed, and nothing else.
//
// The training document records which workout is published as which post (S.wposts, see
// lib/auto-post.js). Two things could leave a post the document does not know about:
//   - a post written by hand before every post was a published workout: it carries a copy of a
//     workout's card (name, date, sets) but no workout id (`wid`), so it could not be edited
//     with its workout, and the workout still offered to be posted;
//   - a document that lost its S.wposts (an import, a reset that was restored) while its posts
//     stayed in the feed: the workouts then looked unpublished although they were in the feed.
// reconcilePosts() reads the author's own posts back and says how to tie each one to its
// workout. It only adds links: no post and no workout is ever removed or changed by it, and a
// link the document already has is never replaced.

const norm = v => String(v || '').trim().toLowerCase()

/**
 * How to tie the author's own `posts` (as the server returns them, newest first or not) to the
 * workouts of document `S`. Returns
 *   wposts  { [workout id]: post id }   links to record in S.wposts
 *   adopt   [{ id, wid }]               hand-written posts to link on the server first
 *                                       (lib/social.js editPost with `wid`), then record
 * A hand-written post is linked only to a workout with the same date and the same name that is
 * not published already, and only when exactly one workout fits: a guess is never made.
 */
export function reconcilePosts(S, posts) {
  const out = { wposts: {}, adopt: [] }
  const workouts = (S?.workouts || []).filter(w => w?.id)
  if (!workouts.length || !Array.isArray(posts)) return out
  const byId = new Map(workouts.map(w => [w.id, w]))
  const wposts = S.wposts || {}
  const deleting = new Set(S.postDel || [])
  const mine = posts.filter(p => p && p.id && p.mine !== false && !deleting.has(p.id))
  // Posts the document already knows, by id: they need nothing.
  const known = new Set(Object.values(wposts).filter(v => v && v !== '-'))
  // Workouts that are, or are about to be, tied to a post.
  const taken = new Set(Object.entries(wposts).filter(([, v]) => v && v !== '-').map(([k]) => k))

  for (const p of mine) {
    if (!p.wid || known.has(p.id) || !byId.has(p.wid)) continue
    const v = wposts[p.wid]
    // Tied to another post already: that link stands.
    if (v && v !== '-' && v !== p.id) continue
    out.wposts[p.wid] = p.id
    taken.add(p.wid)
    known.add(p.id)
  }

  for (const p of mine) {
    if (p.wid || known.has(p.id) || !p.workout?.d) continue
    const fits = workouts.filter(w => w.d === p.workout.d && norm(w.name) === norm(p.workout.name) && !taken.has(w.id))
    if (fits.length !== 1) continue
    out.adopt.push({ id: p.id, wid: fits[0].id })
    taken.add(fits[0].id)
    known.add(p.id)
  }
  return out
}

/** Records links from reconcilePosts in document `s`, in place, never over an existing link. */
export function applyPostLinks(s, links) {
  const next = { ...(s.wposts || {}) }
  let changed = false
  for (const [wid, id] of Object.entries(links || {})) {
    const v = next[wid]
    if (v && v !== '-' && v !== id) continue
    if (!(s.workouts || []).some(w => w?.id === wid) || v === id) continue
    next[wid] = id
    changed = true
  }
  if (changed) s.wposts = next
  return changed
}
