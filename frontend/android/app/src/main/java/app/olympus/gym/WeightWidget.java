package app.olympus.gym;

/** Telos home-screen widget. Body weight: the last weigh-in, the week and the trend. Drawn by TelosWidgets. */
public class WeightWidget extends TelosWidgetProvider {
    @Override
    String kind() {
        return "weight";
    }
}
