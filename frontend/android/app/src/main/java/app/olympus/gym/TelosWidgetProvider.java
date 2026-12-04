package app.olympus.gym;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.os.Bundle;

/**
 * The six Telos widgets share one provider: each names its kind and TelosWidgets draws it from the
 * snapshot the app last left (WidgetsPlugin). Android calls onUpdate when a widget is added, after
 * a reboot and when the launcher asks; the app's own refreshes go through TelosWidgets.refreshAll.
 */
public abstract class TelosWidgetProvider extends AppWidgetProvider {
    abstract String kind();

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) TelosWidgets.render(ctx, mgr, kind(), id);
        TelosWidgets.scheduleMidnight(ctx);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr, int id, Bundle options) {
        // Resized: the Today widget changes layout between its wide and its square size.
        TelosWidgets.render(ctx, mgr, kind(), id);
    }

    @Override
    public void onEnabled(Context ctx) {
        TelosWidgets.scheduleMidnight(ctx);
    }
}
