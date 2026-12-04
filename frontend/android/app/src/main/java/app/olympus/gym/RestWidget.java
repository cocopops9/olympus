package app.olympus.gym;

/** Telos home-screen widget. Rest timer: the rest counting down live during a workout. Drawn by TelosWidgets. */
public class RestWidget extends TelosWidgetProvider {
    @Override
    String kind() {
        return "rest";
    }
}
