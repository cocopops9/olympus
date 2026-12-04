package app.olympus.gym;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

/**
 * The home-screen widgets from the WebView (lib/widget-sync.js).
 *
 *   await Widgets.update({ snapshot })   // what the widgets show, from lib/widgets.js
 *   await Widgets.pin({ kind })          // the phone's own "Add to Home screen" for one widget
 *   await Widgets.info()                 // { pin, placed: { today: 1, … } }
 *   Widgets.addListener('open', ({ target }) => …)   // a widget was tapped
 *
 * A tap on a widget opens MainActivity with the target in the intent. It reaches the page as an
 * 'open' event, kept until a listener takes it, so a tap that cold-starts the app is not lost
 * while the page loads.
 */
@CapacitorPlugin(name = "Widgets")
public class WidgetsPlugin extends Plugin {
    private static WidgetsPlugin instance;
    private static String pending;

    @Override
    public void load() {
        instance = this;
        super.load();
        if (pending != null) {
            String t = pending;
            pending = null;
            deliver(t);
        }
    }

    /** From MainActivity: a widget asked for `target`. */
    static void opened(String target) {
        if (target == null || target.isEmpty()) return;
        if (instance == null) { pending = target; return; }
        instance.deliver(target);
    }

    private void deliver(String target) {
        JSObject data = new JSObject();
        data.put("target", target);
        notifyListeners("open", data, true);
    }

    @PluginMethod
    public void update(PluginCall call) {
        Context ctx = getContext();
        JSONObject snap = call.getObject("snapshot");
        if (ctx == null || snap == null) {
            call.reject("no snapshot");
            return;
        }
        TelosWidgets.saveSnapshot(ctx.getApplicationContext(), snap.toString());
        call.resolve();
    }

    @PluginMethod
    public void info(PluginCall call) {
        Context ctx = getContext();
        JSObject out = new JSObject();
        JSObject placed = new JSObject();
        boolean pin = false;
        if (ctx != null) {
            for (String k : TelosWidgets.KINDS) placed.put(k, TelosWidgets.idsOf(ctx, k).length);
            if (Build.VERSION.SDK_INT >= 26) {
                try { pin = AppWidgetManager.getInstance(ctx).isRequestPinAppWidgetSupported(); } catch (Exception ignored) { /* no */ }
            }
        }
        out.put("pin", pin);
        out.put("placed", placed);
        call.resolve(out);
    }

    @PluginMethod
    public void pin(PluginCall call) {
        Context ctx = getContext();
        Class<?> cls = TelosWidgets.providerOf(call.getString("kind", ""));
        JSObject out = new JSObject();
        if (ctx == null || cls == null || Build.VERSION.SDK_INT < 26) {
            out.put("ok", false);
            call.resolve(out);
            return;
        }
        boolean ok = false;
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
            if (mgr.isRequestPinAppWidgetSupported()) ok = mgr.requestPinAppWidget(new ComponentName(ctx, cls), null, null);
        } catch (Exception ignored) { /* the launcher said no */ }
        out.put("ok", ok);
        call.resolve(out);
    }
}
