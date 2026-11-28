package app.olympus.gym;

/**
 * What the end of a rest does when one of its announcers reaches it: the countdown service, the
 * alarm, or the page's own tick asking for the tone. Pure, so it is tested without a phone.
 *
 * Two bugs it fixes (both: "the end-of-rest sound sometimes does not ring, sometimes rings at
 * random"):
 *
 * 1. An alert that comes late rang anyway. Without the exact-alarm permission the alarm is
 *    inexact and Android may deliver it most of a rest late, and a countdown starved by the OEM's
 *    battery saver catches up whenever the phone next wakes. Either way the tone came in the
 *    middle of the next set, unrelated to any rest. Past LATE_MS an end is announced silently.
 *
 * 2. With the app in front the native side stayed quiet and left the end to the page, but the
 *    page plays only an end it watched live. Opening the app just before the end (the activity
 *    already started, the page still catching up from hidden) left both quiet. Now each end is
 *    claimed once, whoever comes first, and in front the native side plays the tone itself.
 */
final class RestEndPolicy {
    /**
     * How late an end may still ring. 15 s is the app's own step for changing a rest (± 15 s):
     * the smallest stretch of rest the athlete reasons in, and a set is under way soon after.
     * Mirrored in lib/rest-alert.js (REST_END_LATE_MS).
     */
    static final long LATE_MS = 15_000;

    enum Outcome {
        /** Already announced (the other announcer, or the page): nothing more. */
        DONE,
        /** Too late to ring, app on screen: its bar says Ready; only the countdown card goes. */
        DISMISS,
        /** On time, app on screen: the tone only. The page shows Ready and buzzes it itself. */
        TONE_ONLY,
        /** On time, app not on screen: notification, buzz and tone. */
        ALERT,
        /** Too late to ring: the notification, without tone or buzz. */
        QUIET,
    }

    private long claimedFor;

    /** Claims the end `at` for this caller. False when it was already claimed. */
    synchronized boolean claim(long at) {
        if (at > 0 && at == claimedFor) return false;
        claimedFor = at;
        return true;
    }

    /** The alarm or the countdown reached `at`; `now` is the clock when it ran. */
    synchronized Outcome reach(long at, long now, boolean appInFront) {
        if (!claim(at)) return Outcome.DONE;
        boolean late = at > 0 && now - at > LATE_MS;
        if (appInFront) return late ? Outcome.DISMISS : Outcome.TONE_ONLY;
        return late ? Outcome.QUIET : Outcome.ALERT;
    }

    /**
     * The page asks for the end tone of the rest ending at `at` (0: a sound that is not a rest's
     * end, such as a hold's, which always plays). False when that end has already rung.
     */
    synchronized boolean pageTone(long at) {
        if (at <= 0) return true;
        return claim(at);
    }
}
