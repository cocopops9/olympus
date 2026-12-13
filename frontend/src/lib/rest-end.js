// The end of a rest as the page reaches it: whether it rings, and whether the Android alarm for it
// is called off. Pure, beside its test; the native half is RestEndPolicy.java.

// How late an end may still ring: the app's own step for changing a rest (± 15 s), past which the
// next set is under way and a tone reads as random. Mirrored in RestEndPolicy.java (LATE_MS).
export const REST_END_LATE_MS = 15_000

// What the page does when its countdown reaches the end of a rest.
//  - play: the end tone and buzz. Always for an end watched live. In the app also for one the
//    page catches up on screen while it is still timely: opening the app just before the end
//    used to ring nothing, since the native side deferred to the page and the page rang only
//    what it had watched. The native side rings each end once, so this never doubles its ring.
//  - disarm: in the app, an end reached with the page on screen calls off the native alarm and
//    countdown. Left armed, an alarm Android delivered late (an inexact one, a countdown the
//    battery saver held back) rang in the middle of the next set. Hidden, the alarm stays: with
//    the phone locked it is the only thing that can ring, and this tick can come a little early.
export function restEndOnPage({ seenLive, visible, lateMs, mobile }) {
  const timely = lateMs <= REST_END_LATE_MS
  return {
    play: !!seenLive || (!!mobile && !!visible && timely),
    disarm: !!mobile && !!visible,
  }
}

// The end of a hold (a timed set: a plank, a run's segment) as the page reaches it. Booked with the
// same native alarm as a rest, so in the app the end rings with the phone locked or the app away.
// Everything restEndOnPage decides, plus one case of its own:
//  - handOver: in the app, a timely end reached with the page hidden. The hold's own end is the
//    alarm's to ring, but reaching it ticks the set, and the rest that follows books the one alarm
//    slot again, replacing an end that may be due within the second. The page asks the native side
//    for the tone instead, which rings each end once, so an end its alarm has rung stays quiet.
export function holdEndOnPage({ seenLive, visible, lateMs, mobile }) {
  const onPage = restEndOnPage({ seenLive, visible, lateMs, mobile })
  return { ...onPage, handOver: !onPage.play && !!mobile && !visible && lateMs <= REST_END_LATE_MS }
}
