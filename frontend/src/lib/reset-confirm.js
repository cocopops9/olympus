// What "Reset everything" asks before it runs. One tap on a dialog was not enough: on 2026-12-02 a
// profile with 445 workouts was wiped by a confirmation tapped through. The dialog now lists what
// goes, and when there is anything to lose it stays locked until the person types a word, the
// pattern used for irreversible deletes (GitHub's "type the repository name"): a word cannot be
// typed by a stray tap, and typing it means the list above it was in front of the person.

const count = v => (Array.isArray(v) ? v.length : 0)

/** The logged entries a reset deletes, by kind, plus their total. */
export function resetInventory(S) {
  const inv = {
    workouts: count(S?.workouts),
    routines: count(S?.routines),
    bodyweight: count(S?.bodyweight),
    customEx: count(S?.customEx),
  }
  inv.total = inv.workouts + inv.routines + inv.bodyweight + inv.customEx
  return inv
}

/** A profile with nothing logged has nothing to lose, so the plain confirmation is enough. */
export const needsTypedConfirm = inv => (Number(inv?.total) || 0) > 0

// The English word always counts as well as the translated one: a keyboard set to another
// language than the app's must not leave the person unable to confirm.
export const CONFIRM_WORD_EN = 'DELETE'

// The word checks intent, not identity, so the comparison is lenient about everything a keyboard
// varies: case, spacing, Unicode form and accents. Accents and other combining marks are dropped
// from both sides, which also settles Turkish dotted and dotless i without knowing the device's
// locale (the plain toUpperCase is locale-independent on purpose).
const norm = s => String(s ?? '').normalize('NFKD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ').toUpperCase()

/** Whether what was typed is the confirmation word: case, spacing, accents and Unicode form do not matter. */
export function confirmWordMatches(typed, word) {
  const got = norm(typed)
  if (!got) return false
  return got === norm(word) || got === norm(CONFIRM_WORD_EN)
}
