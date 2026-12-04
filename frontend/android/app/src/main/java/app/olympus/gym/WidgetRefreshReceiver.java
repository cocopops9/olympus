package app.olympus.gym;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Just after midnight: the widgets move on to the new day's entry of the snapshot (Today, the
 * week's dots, the streak's ring), with the app closed. The next midnight is booked again.
 */
public class WidgetRefreshReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        TelosWidgets.refreshAll(ctx);
        TelosWidgets.scheduleMidnight(ctx);
    }
}
