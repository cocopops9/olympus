package app.olympus.gym;

/** Telos home-screen widget. Streak: weeks in a row, and this week toward keeping it. Drawn by TelosWidgets. */
public class StreakWidget extends TelosWidgetProvider {
    @Override
    String kind() {
        return "streak";
    }
}
