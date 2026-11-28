package app.olympus.gym;

import static org.junit.Assert.*;

import org.junit.Test;

/** Who rings the end of a rest, and when it is too late to ring (RestEndPolicy). */
public class RestEndPolicyTest {
    private static final long END = 1_700_000_000_000L;

    @Test
    public void onTimeAndLockedRingsInFull() {
        assertEquals(RestEndPolicy.Outcome.ALERT, new RestEndPolicy().reach(END, END, false));
        assertEquals(RestEndPolicy.Outcome.ALERT, new RestEndPolicy().reach(END, END + RestEndPolicy.LATE_MS, false));
    }

    @Test
    public void onScreenTheNativeSidePlaysTheToneItself() {
        // It used to stay quiet and leave the end to the page, which rang only an end it watched live.
        assertEquals(RestEndPolicy.Outcome.TONE_ONLY, new RestEndPolicy().reach(END, END + 200, true));
    }

    @Test
    public void aLateEndIsAnnouncedWithoutSound() {
        assertEquals(RestEndPolicy.Outcome.QUIET, new RestEndPolicy().reach(END, END + RestEndPolicy.LATE_MS + 1, false));
        assertEquals(RestEndPolicy.Outcome.QUIET, new RestEndPolicy().reach(END, END + 90_000, false));
        assertEquals(RestEndPolicy.Outcome.DISMISS, new RestEndPolicy().reach(END, END + 90_000, true));
    }

    @Test
    public void eachEndRingsOnceWhoeverReachesItFirst() {
        RestEndPolicy p = new RestEndPolicy();
        assertEquals(RestEndPolicy.Outcome.ALERT, p.reach(END, END, false));     // the countdown
        assertEquals(RestEndPolicy.Outcome.DONE, p.reach(END, END + 5, false));  // the alarm behind it
        assertFalse(p.pageTone(END));                                            // the page, on reopening

        RestEndPolicy q = new RestEndPolicy();
        assertTrue(q.pageTone(END));                                             // the page, on screen
        assertEquals(RestEndPolicy.Outcome.DONE, q.reach(END, END + 300, true)); // the countdown after it
    }

    @Test
    public void theNextRestRingsAgain() {
        RestEndPolicy p = new RestEndPolicy();
        p.reach(END, END, false);
        assertEquals(RestEndPolicy.Outcome.ALERT, p.reach(END + 120_000, END + 120_000, false));
        assertTrue(p.pageTone(END + 240_000));
    }

    @Test
    public void aHoldsToneIsNotARestsEndAndAlwaysPlays() {
        RestEndPolicy p = new RestEndPolicy();
        assertTrue(p.pageTone(0));
        assertTrue(p.pageTone(0));
        assertEquals(RestEndPolicy.Outcome.ALERT, p.reach(END, END, false));
    }
}
