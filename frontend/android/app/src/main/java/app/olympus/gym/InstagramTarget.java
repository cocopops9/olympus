package app.olympus.gym;

import java.util.List;

/**
 * Which of Instagram's share activities opens its story editor, and which its post editor. Plain
 * Java so it can be tested without a phone. The names are not a documented contract, so an
 * unrecognised set picks nothing and the app falls back to the system share sheet.
 */
final class InstagramTarget {
    private InstagramTarget() {}

    /** The class name to open among `activities`, or null when none is recognised. */
    static String pick(List<String> activities, boolean story) {
        for (String name : activities) {
            String simple = name.substring(name.lastIndexOf('.') + 1);
            boolean wanted = story
                    ? simple.contains("Story")
                    : simple.equals("ShareHandlerActivity") || simple.contains("Feed");
            if (wanted) return name;
        }
        return null;
    }
}
