package app.olympus.gym;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Shader;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.RelativeSizeSpan;
import android.util.Log;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Draws the Telos home-screen widgets (docs/dev/TELOS.md, "Home-screen widgets").
 *
 * The app works out every word a widget shows (lib/widgets.js) and leaves it here as one JSON
 * snapshot, for today and the seven days after, through WidgetsPlugin. Drawing picks the entry for
 * the phone's own date, so the widgets turn the day over at midnight with the app closed. The rest
 * countdown is the one live thing: RestTimerService reports its clock here as it changes, and the
 * widget's Chronometer counts down on its own between reports.
 *
 * Colours come from res/values and res/values-night and are resolved by the launcher, so a widget
 * follows the phone between light and dark without being redrawn. Android widgets cannot blur
 * what is behind them: the glass is a translucent tint, a light edge and the wallpaper through it.
 */
final class TelosWidgets {
    private TelosWidgets() {}

    private static final String TAG = "TelosWidgets";
    static final String PREFS = "telos_widgets";
    static final String ACTION_OPEN = "app.telos.gym.WIDGET_OPEN";
    private static final int FLAGS = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
    private static final int[] T_DOTS = {R.id.t_d0, R.id.t_d1, R.id.t_d2, R.id.t_d3, R.id.t_d4, R.id.t_d5, R.id.t_d6};
    private static final int[] T_LETTERS = {R.id.t_l0, R.id.t_l1, R.id.t_l2, R.id.t_l3, R.id.t_l4, R.id.t_l5, R.id.t_l6};
    private static final int[] K_DOTS = {R.id.k_d0, R.id.k_d1, R.id.k_d2, R.id.k_d3, R.id.k_d4, R.id.k_d5, R.id.k_d6};
    private static final int[] K_LETTERS = {R.id.k_l0, R.id.k_l1, R.id.k_l2, R.id.k_l3, R.id.k_l4, R.id.k_l5, R.id.k_l6};

    static final String[] KINDS = {"today", "week", "streak", "recovery", "weight", "rest"};

    static Class<?> providerOf(String kind) {
        switch (kind) {
            case "today": return TodayWidget.class;
            case "week": return WeekWidget.class;
            case "streak": return StreakWidget.class;
            case "recovery": return RecoveryWidget.class;
            case "weight": return WeightWidget.class;
            case "rest": return RestWidget.class;
            default: return null;
        }
    }

    // ---------------------------------------------------------------- the snapshot

    static void saveSnapshot(Context ctx, String json) {
        prefs(ctx).edit().putString("snapshot", json).apply();
        refreshAll(ctx);
        scheduleMidnight(ctx);
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static JSONObject snapshot(Context ctx) {
        String s = prefs(ctx).getString("snapshot", null);
        if (s == null) return null;
        try { return new JSONObject(s); } catch (Exception e) { return null; }
    }

    static String isoToday() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
    }

    /** Today's entry, or, for a phone not opened in over a week, the newest one there is. */
    private static JSONObject dayOf(JSONObject snap) {
        if (snap == null) return null;
        JSONObject days = snap.optJSONObject("days");
        if (days == null) return null;
        String today = isoToday();
        JSONObject exact = days.optJSONObject(today);
        if (exact != null) return exact;
        String best = null;
        for (Iterator<String> it = days.keys(); it.hasNext(); ) {
            String k = it.next();
            if (k.compareTo(today) <= 0 && (best == null || k.compareTo(best) > 0)) best = k;
        }
        return best == null ? null : days.optJSONObject(best);
    }

    private static String label(JSONObject snap, String key, String fallback) {
        JSONObject l = snap == null ? null : snap.optJSONObject("labels");
        String v = l == null ? null : l.optString(key, null);
        return v == null || v.isEmpty() ? fallback : v;
    }

    // ---------------------------------------------------------------- refreshing

    static int[] idsOf(Context ctx, String kind) {
        Class<?> cls = providerOf(kind);
        if (cls == null) return new int[0];
        try {
            return AppWidgetManager.getInstance(ctx).getAppWidgetIds(new ComponentName(ctx, cls));
        } catch (Exception e) {
            return new int[0];
        }
    }

    static boolean anyPlaced(Context ctx) {
        for (String k : KINDS) if (idsOf(ctx, k).length > 0) return true;
        return false;
    }

    static void refreshAll(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        for (String k : KINDS) for (int id : idsOf(ctx, k)) render(ctx, mgr, k, id);
    }

    /** Books the turn of the day: a minute past midnight, inexact, not waking the phone for it. */
    static void scheduleMidnight(Context ctx) {
        try {
            if (!anyPlaced(ctx)) return;
            Calendar c = Calendar.getInstance();
            c.add(Calendar.DAY_OF_YEAR, 1);
            c.set(Calendar.HOUR_OF_DAY, 0);
            c.set(Calendar.MINUTE, 1);
            c.set(Calendar.SECOND, 0);
            c.set(Calendar.MILLISECOND, 0);
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            Intent i = new Intent(ctx, WidgetRefreshReceiver.class);
            am.set(AlarmManager.RTC, c.getTimeInMillis(), PendingIntent.getBroadcast(ctx, 7301, i, FLAGS));
        } catch (Exception ignored) { /* the next time the app opens turns the day over */ }
    }

    // ---------------------------------------------------------------- the rest countdown

    /**
     * RestTimerService's clock changed: started, paused, nudged, skipped or over. Kept here, so a
     * widget the launcher redraws later still shows it, and the rest widgets are redrawn.
     */
    static void restState(Context ctx, boolean running, boolean paused, long endsAt, long totalMs, long leftMs) {
        prefs(ctx).edit()
                .putBoolean("rest_running", running)
                .putBoolean("rest_paused", paused)
                .putLong("rest_ends", endsAt)
                .putLong("rest_total", totalMs)
                .putLong("rest_left", leftMs)
                .apply();
        int[] ids = idsOf(ctx, "rest");
        if (ids.length == 0) return;
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        for (int id : ids) render(ctx, mgr, "rest", id);
    }

    /** Each second of a rest: only the ring moves (the clock counts down by itself). */
    static void restTick(Context ctx, long leftMs, long totalMs) {
        int[] ids = idsOf(ctx, "rest");
        if (ids.length == 0 || totalMs <= 0) return;
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_rest);
        v.setProgressBar(R.id.x_ring, 1000, (int) Math.max(0, Math.min(1000, 1000 * leftMs / totalMs)), false);
        try { AppWidgetManager.getInstance(ctx).partiallyUpdateAppWidget(ids, v); } catch (Exception ignored) { /* redrawn on the next change */ }
    }

    // ---------------------------------------------------------------- drawing

    static void render(Context ctx, AppWidgetManager mgr, String kind, int id) {
        try {
            RemoteViews views = build(ctx, mgr, kind, id);
            if (views != null) mgr.updateAppWidget(id, views);
        } catch (Exception e) {
            // A widget left as it was beats a launcher error card; the log says why.
            Log.w(TAG, "widget " + kind + " not drawn", e);
        }
    }

    /** What one widget shows now. Package-private for WidgetRenderTest. */
    static RemoteViews build(Context ctx, AppWidgetManager mgr, String kind, int id) {
        JSONObject snap = snapshot(ctx);
        switch (kind) {
            case "today": return today(ctx, mgr, id, snap);
            case "week": return week(ctx, snap);
            case "streak": return streak(ctx, snap);
            case "recovery": return recovery(ctx, snap);
            case "weight": return weight(ctx, mgr, id, snap);
            case "rest": return rest(ctx, snap);
            default: return null;
        }
    }

    private static RemoteViews base(Context ctx, int layout, JSONObject snap, String openTarget) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), layout);
        String look = snap == null ? "glass" : snap.optString("look", "glass");
        int bg = "clear".equals(look) ? R.drawable.w_bg_clear : "solid".equals(look) ? R.drawable.w_bg_solid : R.drawable.w_bg_glass;
        v.setInt(R.id.w_root, "setBackgroundResource", bg);
        v.setOnClickPendingIntent(R.id.w_root, open(ctx, openTarget));
        return v;
    }

    /** Opens the app at a place (lib/widget-links.js reads the target). */
    static PendingIntent open(Context ctx, String target) {
        Intent i = new Intent(ctx, MainActivity.class);
        i.setAction(ACTION_OPEN);
        // The data keeps one PendingIntent per target; extras alone would share one.
        i.setData(Uri.parse("telos-widget://open/" + target));
        i.putExtra("target", target);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, 7400 + Math.abs(target.hashCode() % 500), i, FLAGS);
    }

    /** A text colour from res, resolved by the launcher where it can (Android 12+), so day/night follows. */
    private static void textColor(Context ctx, RemoteViews v, int viewId, int colorRes) {
        if (Build.VERSION.SDK_INT >= 31) v.setColor(viewId, "setTextColor", colorRes);
        else v.setTextColor(viewId, ctx.getColor(colorRes));
    }

    private static void text(RemoteViews v, int id, String s) {
        v.setTextViewText(id, s == null ? "" : s);
    }

    private static void textOrGone(RemoteViews v, int id, String s) {
        boolean has = s != null && !s.isEmpty();
        v.setViewVisibility(id, has ? View.VISIBLE : View.GONE);
        if (has) v.setTextViewText(id, s);
    }

    /** "2 of 3", "78.4 kg": the number at full size, the rest smaller. */
    private static CharSequence leadBig(String s, float rest) {
        if (s == null) return "";
        int sp = s.indexOf(' ');
        if (sp <= 0) return s;
        SpannableString out = new SpannableString(s);
        out.setSpan(new RelativeSizeSpan(rest), sp, s.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return out;
    }

    private static int dotRes(String state) {
        if ("done".equals(state) || "today-done".equals(state)) return R.drawable.w_dot_done;
        if ("today".equals(state)) return R.drawable.w_dot_today;
        if ("plan".equals(state)) return R.drawable.w_dot_plan;
        return R.drawable.w_dot_off;
    }

    private static void dots(Context ctx, RemoteViews v, JSONObject week, int[] dotIds, int[] letterIds) {
        JSONArray dots = week == null ? null : week.optJSONArray("dots");
        for (int i = 0; i < 7; i++) {
            JSONObject d = dots == null ? null : dots.optJSONObject(i);
            String s = d == null ? "off" : d.optString("s", "off");
            v.setImageViewResource(dotIds[i], dotRes(s));
            v.setTextViewText(letterIds[i], d == null ? "" : d.optString("l", ""));
            textColor(ctx, v, letterIds[i], s.startsWith("today") ? R.color.w_acc : R.color.w_fg3);
        }
    }

    // Today: 4 × 2, and a square 2 × 2 when the widget is made smaller.

    private static RemoteViews today(Context ctx, AppWidgetManager mgr, int id, JSONObject snap) {
        if (Build.VERSION.SDK_INT >= 31) {
            Map<SizeF, RemoteViews> sizes = new HashMap<>();
            sizes.put(new SizeF(110f, 110f), todayLayout(ctx, snap, R.layout.widget_today_small));
            sizes.put(new SizeF(250f, 110f), todayLayout(ctx, snap, R.layout.widget_today));
            return new RemoteViews(sizes);
        }
        Bundle o = mgr.getAppWidgetOptions(id);
        int w = o == null ? 250 : o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250);
        return todayLayout(ctx, snap, w >= 230 ? R.layout.widget_today : R.layout.widget_today_small);
    }

    private static RemoteViews todayLayout(Context ctx, JSONObject snap, int layout) {
        RemoteViews v = base(ctx, layout, snap, "today");
        JSONObject day = dayOf(snap);
        JSONObject t = day == null ? null : day.optJSONObject("today");
        boolean wide = layout == R.layout.widget_today;
        if (t == null) {
            text(v, R.id.t_eyebrow, "TELOS");
            text(v, R.id.t_title, label(snap, "open", "Open Telos"));
            text(v, R.id.t_sub, label(snap, "setup", "Open Telos once to fill this in."));
            v.setImageViewResource(R.id.t_glyph, R.drawable.w_ic_dumbbell);
            v.setViewVisibility(R.id.t_cta, View.GONE);
            if (wide) v.setViewVisibility(R.id.t_week, View.INVISIBLE);
            return v;
        }
        String kind = t.optString("kind", "train");
        text(v, R.id.t_eyebrow, t.optString("eyebrow"));
        text(v, R.id.t_title, t.optString("title"));
        textOrGone(v, R.id.t_sub, t.optString("sub"));
        boolean train = "train".equals(kind);
        int tile = train ? R.drawable.w_tile : "done".equals(kind) ? R.drawable.w_tile_done : R.drawable.w_tile_soft;
        int glyph = train ? R.drawable.w_ic_dumbbell : "done".equals(kind) ? R.drawable.w_ic_check : R.drawable.w_ic_moon;
        v.setInt(R.id.t_tile, "setBackgroundResource", tile);
        v.setImageViewResource(R.id.t_glyph, glyph);
        // Start is the one filled button; Plan and See it are quieter.
        v.setViewVisibility(R.id.t_cta, View.VISIBLE);
        v.setInt(R.id.t_cta, "setBackgroundResource", train ? R.drawable.w_pill : R.drawable.w_pill_ghost);
        v.setViewVisibility(R.id.t_cta_icon, train ? View.VISIBLE : View.GONE);
        text(v, R.id.t_cta_text, t.optString("cta"));
        textColor(ctx, v, R.id.t_cta_text, train ? R.color.w_on_acc : R.color.w_fg);
        v.setOnClickPendingIntent(R.id.t_cta, open(ctx, t.optString("action", "today")));
        if (wide) {
            v.setViewVisibility(R.id.t_week, View.VISIBLE);
            dots(ctx, v, day.optJSONObject("week"), T_DOTS, T_LETTERS);
        }
        return v;
    }

    // This week: 4 × 1.

    private static RemoteViews week(Context ctx, JSONObject snap) {
        RemoteViews v = base(ctx, R.layout.widget_week, snap, "plan");
        JSONObject day = dayOf(snap);
        JSONObject wk = day == null ? null : day.optJSONObject("week");
        if (wk == null) {
            // Before the app's first snapshot: a quiet dash, and where to go in the small line.
            text(v, R.id.k_eyebrow, label(snap, "open", "Open Telos").toUpperCase(Locale.getDefault()));
            v.setTextViewText(R.id.k_label, "–");
            dots(ctx, v, null, K_DOTS, K_LETTERS);
            return v;
        }
        text(v, R.id.k_eyebrow, wk.optString("eyebrow"));
        v.setTextViewText(R.id.k_label, leadBig(wk.optString("label"), 0.58f));
        dots(ctx, v, wk, K_DOTS, K_LETTERS);
        return v;
    }

    // Streak: 2 × 2.

    private static RemoteViews streak(Context ctx, JSONObject snap) {
        RemoteViews v = base(ctx, R.layout.widget_streak, snap, "progress");
        JSONObject day = dayOf(snap);
        JSONObject s = day == null ? null : day.optJSONObject("streak");
        if (s == null) {
            text(v, R.id.s_big, "–");
            text(v, R.id.s_unit, "");
            text(v, R.id.s_line, label(snap, "open", "Open Telos"));
            v.setProgressBar(R.id.s_ring, 1000, 0, false);
            return v;
        }
        text(v, R.id.s_eyebrow, s.optString("eyebrow"));
        text(v, R.id.s_big, s.optString("big"));
        text(v, R.id.s_unit, s.optString("unit"));
        text(v, R.id.s_line, s.optString("line"));
        // A sliver at the top on a new week, so the ring reads as a ring and not as nothing.
        double frac = s.optDouble("frac", 0);
        v.setProgressBar(R.id.s_ring, 1000, (int) Math.round(Math.max(0.015, Math.min(1, frac)) * 1000), false);
        return v;
    }

    // Recovery: 2 × 2.

    private static RemoteViews recovery(Context ctx, JSONObject snap) {
        RemoteViews v = base(ctx, R.layout.widget_recovery, snap, "muscles");
        JSONObject day = dayOf(snap);
        JSONObject r = day == null ? null : day.optJSONObject("recovery");
        if (r == null) {
            text(v, R.id.r_big, "–");
            text(v, R.id.r_small, "");
            v.setProgressBar(R.id.r_ring, 1000, 0, false);
            textOrGone(v, R.id.r_fresh, label(snap, "open", "Open Telos"));
            v.setViewVisibility(R.id.r_resting_row, View.GONE);
            return v;
        }
        text(v, R.id.r_eyebrow, r.optString("eyebrow"));
        text(v, R.id.r_big, r.optString("big"));
        text(v, R.id.r_small, r.optString("small"));
        v.setProgressBar(R.id.r_ring, 1000, (int) Math.max(0, Math.min(1000, r.optInt("pct", 100) * 10)), false);
        String fresh = r.optString("fresh"), resting = r.optString("resting");
        v.setViewVisibility(R.id.r_fresh_row, fresh.isEmpty() ? View.GONE : View.VISIBLE);
        text(v, R.id.r_fresh, fresh);
        v.setViewVisibility(R.id.r_resting_row, resting.isEmpty() ? View.GONE : View.VISIBLE);
        text(v, R.id.r_resting, resting);
        return v;
    }

    // Body weight: 2 × 2.

    private static RemoteViews weight(Context ctx, AppWidgetManager mgr, int id, JSONObject snap) {
        RemoteViews v = base(ctx, R.layout.widget_weight, snap, "body");
        v.setOnClickPendingIntent(R.id.b_add, open(ctx, "weigh"));
        JSONObject w = snap == null ? null : snap.optJSONObject("weight");
        if (w == null) {
            v.setViewVisibility(R.id.b_big, View.GONE);
            text(v, R.id.b_delta, label(snap, "open", "Open Telos"));
            v.setViewVisibility(R.id.b_spark, View.GONE);
            return v;
        }
        text(v, R.id.b_eyebrow, w.optString("eyebrow"));
        String big = w.optString("big");
        if (big.isEmpty()) {
            v.setViewVisibility(R.id.b_big, View.GONE);
            text(v, R.id.b_delta, w.optString("line"));
        } else {
            v.setViewVisibility(R.id.b_big, View.VISIBLE);
            v.setTextViewText(R.id.b_big, leadBig(big + " " + w.optString("unit"), 0.44f));
            textOrGone(v, R.id.b_delta, w.optString("delta"));
        }
        JSONArray pts = w.optJSONArray("points");
        if (pts != null && pts.length() > 1) {
            Bundle o = mgr.getAppWidgetOptions(id);
            int wDp = o == null ? 150 : Math.max(80, o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 150) - 32);
            v.setImageViewBitmap(R.id.b_spark, spark(ctx, pts, wDp, 40));
            v.setViewVisibility(R.id.b_spark, View.VISIBLE);
        } else {
            v.setViewVisibility(R.id.b_spark, View.GONE);
        }
        return v;
    }

    /**
     * The trend line, drawn once into a bitmap: points run 0 (lightest) to 1 (heaviest). One mid
     * cobalt that reads on light and dark glass alike, since a bitmap does not follow the theme.
     */
    static Bitmap spark(Context ctx, JSONArray pts, int wDp, int hDp) {
        float d = ctx.getResources().getDisplayMetrics().density;
        int w = Math.max(1, Math.round(wDp * d)), h = Math.max(1, Math.round(hDp * d));
        Bitmap bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(bmp);
        int color = 0xFF4A63F5;
        // Room for the end dot and its halo (7 dp) on every side, so neither is cut off.
        float pad = 8 * d, top = 8 * d, bottom = h - 8 * d;
        int n = pts.length();
        Path line = new Path();
        float lx = 0, ly = 0;
        for (int i = 0; i < n; i++) {
            float x = pad + (w - 2 * pad) * i / (n - 1);
            float y = bottom - (float) pts.optDouble(i, 0.5) * (bottom - top);
            if (i == 0) line.moveTo(x, y); else line.lineTo(x, y);
            lx = x; ly = y;
        }
        Path fill = new Path(line);
        fill.lineTo(lx, h);
        fill.lineTo(pad, h);
        fill.close();
        Paint f = new Paint(Paint.ANTI_ALIAS_FLAG);
        f.setShader(new LinearGradient(0, 0, 0, h, 0x384A63F5, 0x004A63F5, Shader.TileMode.CLAMP));
        c.drawPath(fill, f);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setStyle(Paint.Style.STROKE);
        p.setStrokeWidth(2.2f * d);
        p.setStrokeCap(Paint.Cap.ROUND);
        p.setStrokeJoin(Paint.Join.ROUND);
        p.setColor(color);
        c.drawPath(line, p);
        Paint dot = new Paint(Paint.ANTI_ALIAS_FLAG);
        dot.setColor(0x2E4A63F5);
        c.drawCircle(lx, ly, 7 * d, dot);
        dot.setColor(color);
        c.drawCircle(lx, ly, 3.4f * d, dot);
        return bmp;
    }

    // Rest timer: 4 × 1. Counting down during a rest; between rests, the session; with no
    // session, today's plan and a Start.

    private static RemoteViews rest(Context ctx, JSONObject snap) {
        RemoteViews v = base(ctx, R.layout.widget_rest, snap, "workout");
        SharedPreferences p = prefs(ctx);
        long now = System.currentTimeMillis();
        boolean running = p.getBoolean("rest_running", false);
        boolean paused = p.getBoolean("rest_paused", false);
        long ends = p.getLong("rest_ends", 0), total = p.getLong("rest_total", 0), held = p.getLong("rest_left", 0);
        long left = paused ? held : ends - now;
        // A rest whose end went by more than a few seconds ago (the app was closed in between,
        // say) is over, whatever was last written.
        boolean live = running && (paused ? held > 0 : left > -3000);
        JSONObject r = snap == null ? null : snap.optJSONObject("rest");
        if (live) {
            v.setViewVisibility(R.id.x_live, View.VISIBLE);
            v.setViewVisibility(R.id.x_idle, View.GONE);
            long shown = Math.max(0, left);
            if (Build.VERSION.SDK_INT >= 24) {
                v.setChronometerCountDown(R.id.x_clock, true);
                v.setChronometer(R.id.x_clock, SystemClock.elapsedRealtime() + shown, null, !paused);
            } else {
                v.setTextViewText(R.id.x_clock, RestAlert.clock((int) (shown / 1000)));
            }
            v.setProgressBar(R.id.x_ring, 1000, total > 0 ? (int) Math.max(0, Math.min(1000, 1000 * shown / total)) : 1000, false);
            text(v, R.id.x_eyebrow, r == null ? "REST" : r.optString("eyebrow", "REST"));
            text(v, R.id.x_title, r == null ? "" : r.optString("title"));
            textOrGone(v, R.id.x_next, r == null ? "" : r.optString("next"));
            Intent plus = new Intent(ctx, RestTimerService.class).setAction(RestAlert.ACTION_PLUS);
            Intent skip = new Intent(ctx, RestTimerService.class).setAction(RestAlert.ACTION_SKIP);
            v.setOnClickPendingIntent(R.id.x_plus, PendingIntent.getService(ctx, 7361, plus, FLAGS));
            v.setOnClickPendingIntent(R.id.x_skip, PendingIntent.getService(ctx, 7362, skip, FLAGS));
            return v;
        }
        v.setViewVisibility(R.id.x_live, View.GONE);
        v.setViewVisibility(R.id.x_idle, View.VISIBLE);
        v.setInt(R.id.x_tile, "setBackgroundResource", R.drawable.w_tile);
        v.setImageViewResource(R.id.x_glyph, R.drawable.w_ic_dumbbell);
        if (r != null) {
            // A session under way, between rests.
            text(v, R.id.x_idle_eyebrow, r.optString("eyebrow"));
            text(v, R.id.x_idle_title, r.optString("title"));
            pill(ctx, v, R.id.x_cta, R.id.x_cta_icon, R.id.x_cta_text, label(snap, "resume", "Resume"), true, "workout");
            return v;
        }
        JSONObject day = dayOf(snap);
        JSONObject t = day == null ? null : day.optJSONObject("today");
        text(v, R.id.x_idle_eyebrow, label(snap, "ready", "READY WHEN YOU ARE"));
        if (t == null) {
            text(v, R.id.x_idle_title, label(snap, "open", "Open Telos"));
            v.setViewVisibility(R.id.x_cta, View.GONE);
            return v;
        }
        String kind = t.optString("kind", "train");
        text(v, R.id.x_idle_title, t.optString("title"));
        if ("train".equals(kind)) {
            pill(ctx, v, R.id.x_cta, R.id.x_cta_icon, R.id.x_cta_text, label(snap, "start", "Start"), true, "start");
        } else {
            v.setInt(R.id.x_tile, "setBackgroundResource", "done".equals(kind) ? R.drawable.w_tile_done : R.drawable.w_tile_soft);
            v.setImageViewResource(R.id.x_glyph, "done".equals(kind) ? R.drawable.w_ic_check : R.drawable.w_ic_moon);
            v.setViewVisibility(R.id.x_cta, View.GONE);
        }
        return v;
    }

    private static void pill(Context ctx, RemoteViews v, int box, int icon, int txt, String label, boolean filled, String target) {
        v.setViewVisibility(box, View.VISIBLE);
        v.setInt(box, "setBackgroundResource", filled ? R.drawable.w_pill : R.drawable.w_pill_ghost);
        v.setViewVisibility(icon, filled ? View.VISIBLE : View.GONE);
        v.setTextViewText(txt, label);
        textColor(ctx, v, txt, filled ? R.color.w_on_acc : R.color.w_fg);
        v.setOnClickPendingIntent(box, open(ctx, target));
    }
}
