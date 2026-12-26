package app.longhand.focus.widgets;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.SizeF;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;
import app.longhand.focus.MainActivity;
import app.longhand.focus.R;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.LinkedHashMap;
import java.util.Map;
import org.json.JSONObject;

/** Builds every widget from the stored snapshot and arranges the next time they have to change. */
public final class Widgets {

    static final String COMMAND = "app.longhand.focus.widget.COMMAND";
    static final String TICK = "app.longhand.focus.widget.TICK";
    /** The running session, round or step is over. */
    static final String END = "app.longhand.focus.widget.END";
    /** The live notification was swiped away. */
    static final String HIDE = "app.longhand.focus.widget.HIDE";
    static final String EXTRA = "lh_cmd";

    private static final Class<?>[] KINDS = {
        TimerWidget.class, RingWidget.class, StreakWidget.class, DayWidget.class, WeeksWidget.class, StartWidget.class, RoutinesWidget.class
    };

    public static void updateAll(Context c) {
        Live.ring(c);
        AppWidgetManager manager = AppWidgetManager.getInstance(c);
        Model m = new Model(Store.read(c));
        Live.sync(c, m);
        Live.schedule(c, m);
        boolean any = m.run != null && m.live && !m.finished && !Store.hidden(c);
        for (Class<?> kind : KINDS) {
            for (int id : manager.getAppWidgetIds(new ComponentName(c, kind))) {
                any = true;
                update(c, manager, id, kind, m);
            }
        }
        schedule(c, any ? m : null);
    }

    private static void update(Context c, AppWidgetManager manager, int id, Class<?> kind, Model m) {
        Bundle o = manager.getAppWidgetOptions(id);
        boolean wide = kind == TimerWidget.class || kind == WeeksWidget.class || kind == RoutinesWidget.class;
        boolean big = kind == DayWidget.class;
        float dw = wide || big ? 340 : 170, dh = big ? 380 : 180;
        if (Build.VERSION.SDK_INT >= 31) {
            ArrayList<SizeF> sizes = o.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES);
            if (sizes != null && !sizes.isEmpty()) {
                Map<SizeF, RemoteViews> views = new LinkedHashMap<>();
                // Portrait and landscape; more would not fit in one update's bitmap allowance.
                for (SizeF s : sizes.subList(0, Math.min(2, sizes.size()))) {
                    views.put(s, build(c, kind, m, s.getWidth(), s.getHeight()));
                }
                manager.updateAppWidget(id, new RemoteViews(views));
                return;
            }
        }
        float minW = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH), maxW = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH);
        float minH = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT), maxH = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT);
        boolean portrait = c.getResources().getConfiguration().orientation != Configuration.ORIENTATION_LANDSCAPE;
        float w = portrait ? minW : maxW, h = portrait ? maxH : minH;
        manager.updateAppWidget(id, build(c, kind, m, w > 0 ? w : dw, h > 0 ? h : dh));
    }

    private static RemoteViews build(Context c, Class<?> kind, Model m, float w, float h) {
        Draw d = new Draw(c, m.light);
        if (kind == TimerWidget.class) return timer(c, d, m, w, h);
        if (kind == RingWidget.class) return ring(c, d, m, w, h);
        if (kind == StreakWidget.class) return streak(c, d, m, w, h);
        if (kind == DayWidget.class) return day(c, d, m, w, h);
        if (kind == WeeksWidget.class) return weeks(c, d, m, w, h);
        if (kind == StartWidget.class) return start(c, d, w, h);
        return routines(c, d, m, w, h);
    }

    private static RemoteViews base(Context c, Draw d, int layout, float w, float h, String page) {
        RemoteViews v = new RemoteViews(c.getPackageName(), layout);
        float radius = 22;
        if (Build.VERSION.SDK_INT >= 31) {
            radius = c.getResources().getDimension(android.R.dimen.system_app_widget_background_radius)
                / c.getResources().getDisplayMetrics().density;
        }
        v.setImageViewBitmap(R.id.card, d.card(w, h, Math.max(16, Math.min(28, radius))));
        JSONObject tap = command("open");
        put(tap, "p", page);
        v.setOnClickPendingIntent(android.R.id.background, open(c, tap.toString()));
        return v;
    }

    private static void padding(Context c, RemoteViews v, int dp) {
        int px = Math.round(dp * c.getResources().getDisplayMetrics().density);
        v.setViewPadding(R.id.content, px, px, px, px);
    }

    private static void size(RemoteViews v, int id, float sp) {
        v.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_SP, sp);
    }

    private static void colour(RemoteViews v, int color, int... ids) {
        for (int id : ids) v.setTextColor(id, color);
    }

    private static void show(RemoteViews v, int id, boolean on) {
        v.setViewVisibility(id, on ? View.VISIBLE : View.GONE);
    }

    private static void background(RemoteViews v, int id, int drawable) {
        v.setInt(id, "setBackgroundResource", drawable);
    }

    // ---- the widgets ----

    private static RemoteViews timer(Context c, Draw d, Model m, float w, float h) {
        RemoteViews v = base(c, d, R.layout.widget_timer, w, h, "focus");
        colour(v, d.text2, R.id.label, R.id.range);
        colour(v, d.text, R.id.name, R.id.count, R.id.still, R.id.more);
        background(v, R.id.toggle, d.light ? R.drawable.widget_round_light : R.drawable.widget_round);
        background(v, R.id.more, d.light ? R.drawable.widget_round_light : R.drawable.widget_round);
        background(v, R.id.pill, d.light ? R.drawable.widget_pill_light : R.drawable.widget_pill);
        v.setTextColor(R.id.pill, d.light ? 0xFFFFFFFF : 0xFF111111);
        v.setInt(R.id.toggle, "setColorFilter", d.text);
        // a short widget keeps the words, the clock and the buttons
        show(v, R.id.ruler, h >= 150);
        padding(c, v, h >= 150 ? 18 : 11);
        float big = h >= 150 && w >= 320 ? 44 : 32;
        size(v, R.id.count, big);
        size(v, R.id.still, big);

        JSONObject run = m.run;
        boolean running = run != null && !m.finished;
        boolean timed = run != null && !run.isNull("total") && run.optLong("total") > 0;
        boolean paused = running && run.optBoolean("paused");
        show(v, R.id.count, running && !paused);
        show(v, R.id.still, paused || m.finished);
        show(v, R.id.toggle, running);
        show(v, R.id.more, running && timed);
        show(v, R.id.pill, !running);

        String label, name, range = "";
        float progress = -1;
        if (run != null) {
            name = run.optString("name");
            String mode = run.optString("mode");
            label = m.finished ? "Done" : paused ? "Paused" : run.optBoolean("brk") ? "Break" : mode.equals("breathe") ? "Breathing" : "Focusing";
            if (name.isEmpty()) name = run.optBoolean("brk") ? "Break" : "Focus";
            long el = Store.elapsed(run, m.now);
            if (timed) progress = m.finished ? 1 : el / (float) run.optLong("total");
            long left = timed ? run.optLong("total") - el : el;
            if (running && !paused) {
                long base = SystemClock.elapsedRealtime() + (timed ? run.optLong("end") - m.now : run.optLong("start") - m.now);
                v.setChronometerCountDown(R.id.count, timed);
                v.setChronometer(R.id.count, base, null, true);
                range = timed ? m.clock(run.optLong("start")) + " to " + m.clock(run.optLong("end")) : "Since " + m.clock(run.optLong("start"));
            } else {
                v.setTextViewText(R.id.still, m.finished ? "0:00" : hms(left));
            }
            v.setImageViewResource(R.id.toggle, paused ? R.drawable.widget_ic_play : R.drawable.widget_ic_pause);
            v.setContentDescription(R.id.toggle, paused ? "Resume" : "Pause");
            v.setOnClickPendingIntent(R.id.toggle, send(c, command("pause")));
            v.setOnClickPendingIntent(R.id.more, send(c, command("more")));
            if (m.finished) {
                v.setTextViewText(R.id.pill, "Finish");
                v.setOnClickPendingIntent(R.id.pill, send(c, command("finish")));
            }
        } else if (m.next != null) {
            int s = m.next.optInt("s");
            label = (m.next.optBoolean("today") ? "Next, at " : m.next.optString("w") + " at ") + m.time(s);
            name = m.next.optString("n");
            int length = 0, nearest = Integer.MAX_VALUE;
            long task = 0;
            // the planned item of that name closest to that time
            for (int i = 0; i < m.items.length(); i++) {
                JSONObject it = m.items.optJSONObject(i);
                int off = Math.abs(it.optInt("s") - s);
                if (off >= nearest || it.optString("st").equals("done") || !it.optString("n").equals(name)) continue;
                nearest = off;
                length = it.optInt("d");
                if (m.next.optBoolean("today")) task = it.optLong("id");
            }
            if (length > 0) range = Model.dur(length);
            startPill(c, v, length > 0 ? length : 25, task);
        } else {
            label = "Free";
            name = "Nothing planned yet";
            range = "25m";
            startPill(c, v, 25, 0);
        }
        v.setTextViewText(R.id.label, label);
        v.setTextViewText(R.id.name, name);
        v.setTextViewText(R.id.range, range);
        v.setImageViewBitmap(R.id.ruler, d.ruler(Math.max(120, w - 36), progress, run != null && !timed));
        v.setContentDescription(R.id.ruler, progress < 0 ? "" : Math.round(progress * 100) + " percent done");
        return v;
    }

    /** Starts the task itself when the plan has it, else a free session of that length. */
    private static void startPill(Context c, RemoteViews v, int minutes, long task) {
        v.setTextViewText(R.id.pill, "Start");
        v.setContentDescription(R.id.pill, "Start " + Model.dur(minutes));
        JSONObject cmd = command("start");
        put(cmd, "m", minutes);
        if (task > 0) put(cmd, "id", task);
        v.setOnClickPendingIntent(R.id.pill, open(c, cmd.toString()));
    }

    private static RemoteViews ring(Context c, Draw d, Model m, float w, float h) {
        RemoteViews v = base(c, d, R.layout.widget_ring, w, h, "today");
        boolean small = w < 150 || h < 150;
        padding(c, v, small ? 9 : 16);
        size(v, R.id.label, small ? 11 : 14);
        float size = Math.max(56, Math.min(142, Math.min(w - (small ? 18 : 36), h - (small ? 42 : 62))));
        v.setImageViewBitmap(R.id.ring, d.ring(size, m.focused, m.goal));
        String of = m.goal > 0 ? "of " + Model.dur(m.goal) + " today" : "today";
        v.setTextViewText(R.id.label, of);
        colour(v, d.text2, R.id.label);
        v.setContentDescription(R.id.ring, "Focused " + Model.dur(m.focused) + " " + of);
        return v;
    }

    private static RemoteViews streak(Context c, Draw d, Model m, float w, float h) {
        RemoteViews v = base(c, d, R.layout.widget_streak, w, h, "insights");
        boolean small = w < 150 || h < 150;
        padding(c, v, small ? 12 : 18);
        size(v, R.id.days, !small ? 30 : m.streak < 100 ? 22 : 17);
        show(v, R.id.label, h >= 150);
        v.setImageViewBitmap(R.id.dots, d.streak(m.streak, Math.min(112, w - (small ? 24 : 36))));
        v.setTextViewText(R.id.days, m.streak + (m.streak == 1 ? " day" : " days"));
        colour(v, d.text, R.id.days);
        colour(v, d.text2, R.id.label);
        v.setContentDescription(R.id.dots, "Streak of " + m.streak + (m.streak == 1 ? " day" : " days"));
        return v;
    }

    private static RemoteViews day(Context c, Draw d, Model m, float w, float h) {
        RemoteViews v = base(c, d, R.layout.widget_day, w, h, "plan");
        v.setImageViewBitmap(R.id.dial, d.dial(Math.max(100, Math.min(w, h) - 24), m));
        v.setContentDescription(R.id.dial, m.items.length() == 0 ? "Today on a clock. Free, nothing planned yet"
            : "Today on a clock, " + Model.dur(m.left) + " of work left");
        return v;
    }

    private static RemoteViews weeks(Context c, Draw d, Model m, float w, float h) {
        RemoteViews v = base(c, d, R.layout.widget_weeks, w, h, "insights");
        colour(v, d.text, R.id.title);
        colour(v, d.text2, R.id.best);
        String best = m.best > 0 ? "Longest day " + Model.dur(m.best) : "";
        v.setTextViewText(R.id.best, best);
        show(v, R.id.best, w >= 290);
        v.setImageViewBitmap(R.id.heat, d.heat(Math.max(100, w - 36), Math.max(42, Math.min(150, h - 36 - 36)), m));
        v.setContentDescription(R.id.heat, "Focus over the last 16 weeks. " + best);
        return v;
    }

    private static RemoteViews start(Context c, Draw d, float w, float h) {
        RemoteViews v = base(c, d, R.layout.widget_start, w, h, "focus");
        colour(v, d.text2, R.id.title);
        padding(c, v, h >= 150 ? 18 : 12);
        show(v, R.id.title, h >= 150);
        int[] ids = { R.id.m15, R.id.m25, R.id.m50, R.id.m90 };
        int[] minutes = { 15, 25, 50, 90 };
        for (int i = 0; i < ids.length; i++) {
            colour(v, d.text, ids[i]);
            background(v, ids[i], d.light ? R.drawable.widget_tile_light : R.drawable.widget_tile);
            v.setContentDescription(ids[i], "Start " + minutes[i] + " minutes");
            v.setOnClickPendingIntent(ids[i], open(c, start(minutes[i])));
        }
        return v;
    }

    private static RemoteViews routines(Context c, Draw d, Model m, float w, float h) {
        RemoteViews v = base(c, d, R.layout.widget_routines, w, h, "routines");
        int total = m.routines.length(), done = 0;
        JSONObject next = null;
        for (int i = 0; i < total; i++) {
            JSONObject r = m.routines.optJSONObject(i);
            if (r.optBoolean("done")) done++;
            else if (next == null) next = r;
        }
        v.setImageViewBitmap(R.id.orbits, d.orbits(Math.max(60, Math.min(140, Math.min(h - (h >= 170 ? 36 : 24), w * 0.4f))), m.routines));
        v.setContentDescription(R.id.orbits, "Routines over the last four weeks");
        padding(c, v, h >= 170 ? 18 : 12);
        colour(v, d.text2, R.id.label, R.id.when);
        colour(v, d.text, R.id.name);
        background(v, R.id.pill, d.light ? R.drawable.widget_pill_light : R.drawable.widget_pill);
        v.setTextColor(R.id.pill, d.light ? 0xFFFFFFFF : 0xFF111111);

        show(v, R.id.label, total > 0);
        show(v, R.id.when, total > 0 || m.stale);
        show(v, R.id.pill, next != null);
        show(v, R.id.gap, total > 0);
        if (total == 0) {
            v.setTextViewText(R.id.name, m.stale ? "Routines" : "No routines today");
            v.setTextViewText(R.id.when, "Open Longhand for today");
        } else {
            v.setTextViewText(R.id.label, done + " of " + total + (total == 1 ? " routine" : " routines"));
            v.setTextViewText(R.id.name, next == null ? "All done" : next.optString("n"));
            v.setTextViewText(R.id.when, next == null ? "See you tomorrow" : "Next, at " + m.time(next.optInt("t")));
        }
        if (next != null) {
            JSONObject tick = command("routine");
            put(tick, "id", next.optString("id"));
            v.setContentDescription(R.id.pill, "Done: " + next.optString("n"));
            v.setOnClickPendingIntent(R.id.pill, send(c, tick));
        }
        return v;
    }

    // ---- buttons ----

    static JSONObject command(String a) {
        JSONObject o = new JSONObject();
        put(o, "a", a);
        return o;
    }

    static void put(JSONObject o, String key, Object value) {
        try {
            o.put(key, value);
        } catch (org.json.JSONException ignored) {
            // only a null key or a NaN can fail
        }
    }

    private static String start(int minutes) {
        JSONObject o = command("start");
        put(o, "m", minutes);
        return o.toString();
    }

    /** A press that stays on the Home Screen. */
    static PendingIntent send(Context c, JSONObject cmd) {
        Intent i = new Intent(c, WidgetReceiver.class).setAction(COMMAND)
            .setData(Uri.fromParts("longhand", cmd.toString(), null)).putExtra(EXTRA, cmd.toString());
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** A press that opens the app; the plugin queues the command when the activity receives it. */
    static PendingIntent open(Context c, String cmd) {
        Intent i = new Intent(c, MainActivity.class).setAction(Intent.ACTION_VIEW)
            .setData(Uri.fromParts("longhand", cmd, null)).putExtra(EXTRA, cmd)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // ---- time ----

    static String hms(long s) {
        long h = s / 3600, m = s / 60 % 60;
        return h > 0 ? String.format(java.util.Locale.US, "%d:%02d:%02d", h, m, s % 60) : String.format(java.util.Locale.US, "%02d:%02d", m, s % 60);
    }

    /**
     * One inexact alarm for the next moment something changes: the session's end or its next ruler tick,
     * a task starting or ending, midnight. Android may deliver an inexact alarm late by up to three quarters
     * of the wait, so it asks for four sevenths of the way each time and closes in without ever overshooting.
     */
    private static void schedule(Context c, Model m) {
        AlarmManager alarms = c.getSystemService(AlarmManager.class);
        PendingIntent tick = PendingIntent.getBroadcast(c, 0, new Intent(c, WidgetReceiver.class).setAction(TICK),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (m == null) {
            alarms.cancel(tick);
            return;
        }
        Calendar k = Calendar.getInstance();
        k.set(Calendar.HOUR_OF_DAY, 0);
        k.set(Calendar.MINUTE, 0);
        k.set(Calendar.SECOND, 1);
        k.set(Calendar.MILLISECOND, 0);
        long dayStart = k.getTimeInMillis();
        k.add(Calendar.DAY_OF_MONTH, 1);
        long at = k.getTimeInMillis();
        for (int i = 0; i < m.items.length(); i++) {
            JSONObject it = m.items.optJSONObject(i);
            for (int min : new int[] { it.optInt("s"), it.optInt("s") + it.optInt("d") }) {
                long t = dayStart + min * 60000L;
                if (t > m.now + 500) at = Math.min(at, t);
            }
        }
        JSONObject run = m.run;
        if (run != null && !m.finished && !run.optBoolean("paused") && !run.isNull("end")) {
            long end = run.optLong("end");
            long step = Math.max(60000, run.optLong("total") * 1000 / 40);
            at = Math.min(at, Math.min(end, m.now + step * 7 / 4));
        }
        alarms.set(AlarmManager.RTC, m.now + Math.max(1000, (at - m.now) * 4 / 7), tick);
    }
}
