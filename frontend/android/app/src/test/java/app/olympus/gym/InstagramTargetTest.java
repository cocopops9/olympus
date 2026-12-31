package app.olympus.gym;

import static org.junit.Assert.*;

import java.util.Arrays;
import java.util.List;
import org.junit.Test;

/** Which Instagram activity a picture is handed to (InstagramTarget). */
public class InstagramTargetTest {
    private static final List<String> ACTIVITIES = Arrays.asList(
            "com.instagram.direct.share.handler.DirectShareHandlerActivity",
            "com.instagram.share.handleractivity.ReelShareHandlerActivity",
            "com.instagram.share.handleractivity.StoryShareHandlerActivity",
            "com.instagram.share.handleractivity.ShareHandlerActivity");

    @Test
    public void aStoryGoesToTheStoryEditor() {
        assertEquals("com.instagram.share.handleractivity.StoryShareHandlerActivity", InstagramTarget.pick(ACTIVITIES, true));
    }

    @Test
    public void aPostGoesToTheFeedEditorNotToMessagesOrReels() {
        assertEquals("com.instagram.share.handleractivity.ShareHandlerActivity", InstagramTarget.pick(ACTIVITIES, false));
    }

    @Test
    public void unknownNamesPickNothing() {
        assertNull(InstagramTarget.pick(Arrays.asList("com.instagram.Other"), true));
        assertNull(InstagramTarget.pick(Arrays.asList("com.instagram.Other"), false));
    }
}
