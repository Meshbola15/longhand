package app.longhand.focus.widgets;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import app.longhand.focus.R;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The running session as an ongoing notification, and the alerts when it, a round or a step ends. Both come from the
 * stored snapshot and not from the page, so they are right even when the app has been closed. The system counts the time
 * down by itself. On Android 16 this is a Live Update, with the time in the status bar.
 */
final class Live {

    /** Also in native.js, which leaves this one alone when it clears the others. */
    static final int ID = 900001;
    private static final int ALERT = 900002;
    private static final String CHANNEL = "live", ALERTS = "sessions";
    private static final int ORANGE = 0xFFF0620A;
    /** An alert this late, after the phone was off, says nothing useful. */
    private static final long LATE = 3 * 3600000L;

    static boolean allowed(Context c) {
        channels(c);
        NotificationManager all = c.getSystemService(NotificationManager.class);
        return all.areNotificationsEnabled() && all.getNotificationChannel(CHANNEL).getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    /** Shows, changes or removes the notification to match the snapshot. */
    static void sync(Context c, Model m) {
        NotificationManager all = c.getSystemService(NotificationManager.class);
        if (m.run == null) Store.hide(c, false); // the next session shows again
        // Once it is over, the alert says so and has the Finish button. With alerts turned off, this one does.
        boolean said = m.finished && text(m.run, "t") != null;
        if (m.run == null || !m.live || said || Store.hidden(c)) {
            all.cancel(ID);
            return;
        }
        channels(c);
        all.notify(ID, build(c, m));
    }

    private static Notification build(Context c, Model m) {
        JSONObject run = m.run;
        String name = run.optString("name");
        boolean brk = run.optBoolean("brk"), paused = !m.finished && run.optBoolean("paused");
        boolean timed = !run.isNull("total") && run.optLong("total") > 0;
        if (name.isEmpty()) name = brk ? "Break" : "Focus";
        long el = Store.elapsed(run, m.now), total = run.optLong("total");
        String step = text(run, "n"), verb = step != null ? step : brk ? "Break" : run.optString("mode").equals("breathe") ? "Breathing" : "Focusing";
        String note = m.finished ? "Finished"
            : paused ? timed ? "Paused, " + Widgets.hms(total - el) + " left" : "Paused at " + Widgets.hms(el)
            : timed ? verb + " until " + m.clock(run.optLong("end")) : verb + " since " + m.clock(run.optLong("start"));

        NotificationCompat.Builder b = base(c, m, note).setContentTitle(name)
            // For anyone who hides private notifications on the Lock Screen: the time, without the name of the task
            .setPublicVersion(base(c, m, note).setContentTitle("Longhand").build())
            .setDeleteIntent(broadcast(c, Widgets.HIDE));
        if (!m.finished) b.addAction(paused ? R.drawable.widget_ic_play : R.drawable.widget_ic_pause, paused ? "Resume" : "Pause", Widgets.send(c, Widgets.command("pause")));
        if (timed && !m.finished) b.addAction(0, "+5 min", Widgets.send(c, Widgets.command("more")));
        b.addAction(0, "Finish", Widgets.send(c, Widgets.command("finish")));
        if (timed) {
            if (Build.VERSION.SDK_INT >= 36) {
                b.setStyle(new NotificationCompat.ProgressStyle()
                    .addProgressSegment(new NotificationCompat.ProgressStyle.Segment((int) total).setColor(ORANGE)).setProgress((int) el));
            } else if (!paused) {
                // Folded up, the bar takes the place of the text, so a paused session goes without. Before Android 12 it does so unfolded too.
                b.setProgress((int) total, (int) el, false);
                if (Build.VERSION.SDK_INT < 31) b.setSubText(note);
            }
        }
        return b.build();
    }

    private static NotificationCompat.Builder base(Context c, Model m, String note) {
        JSONObject run = m.run, tap = Widgets.command("open");
        Widgets.put(tap, "p", "focus");
        boolean ticking = !m.finished && !run.optBoolean("paused"), down = !run.isNull("end");
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_live).setColor(ORANGE).setContentText(note)
            .setContentIntent(Widgets.open(c, tap.toString()))
            .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
            .setOngoing(!m.finished).setOnlyAlertOnce(true).setRequestPromotedOngoing(!m.finished)
            .setShowWhen(ticking).setUsesChronometer(ticking);
        if (ticking) b.setWhen(run.optLong(down ? "end" : "start")).setChronometerCountDown(down);
        else b.setShortCriticalText(m.finished ? "Done" : "Paused");
        return b;
    }

    /** Says that a session, a round or a step is over: the latest one that has ended and was not said yet. */
    static void ring(Context c) {
        JSONObject s = Store.read(c), run = s.optJSONObject("run");
        if (run == null || run.optBoolean("paused") || run.isNull("end")) return;
        JSONArray ph = run.optJSONArray("ph");
        long now = System.currentTimeMillis(), at = run.optLong("end"), last = 0;
        int over = -1;
        for (int i = 0; ph != null && i < ph.length(); i++) {
            if (i > 0) at += ph.optJSONObject(i).optLong("m") * 1000;
            if (at > now + 500) break;
            over = i;
            last = at;
        }
        // The page rounds to the second, so the same end can come back slightly moved.
        if (over < 0 || last <= Store.rung(c) + 3000) return;
        Store.rung(c, last);
        JSONObject p = ph.optJSONObject(over);
        if (p.isNull("t") || now - last > LATE) return;
        channels(c);
        JSONObject tap = Widgets.command("open");
        Widgets.put(tap, "p", "focus");
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, ALERTS)
            .setSmallIcon(R.drawable.ic_bell).setContentTitle(p.optString("t")).setContentText(p.optString("b"))
            .setStyle(new NotificationCompat.BigTextStyle().bigText(p.optString("b")))
            .setContentIntent(Widgets.open(c, tap.toString())).setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_ALARM).setPriority(NotificationCompat.PRIORITY_HIGH).setWhen(last).setShowWhen(true);
        // A minute of breathing and a routine finish by themselves
        if (over == ph.length() - 1 && run.optString("mode").equals("session")) b.addAction(0, "Finish", Widgets.send(c, Widgets.command("finish")));
        c.getSystemService(NotificationManager.class).notify(ALERT, b.build());
    }

    /** The one exact alarm, for the moment the running part ends. */
    static void schedule(Context c, Model m) {
        AlarmManager alarms = c.getSystemService(AlarmManager.class);
        PendingIntent end = broadcast(c, Widgets.END);
        JSONObject run = m.run;
        if (run == null || m.finished || run.optBoolean("paused") || run.isNull("end")) {
            alarms.cancel(end);
        } else if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()) {
            alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, run.optLong("end"), end);
        } else {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, run.optLong("end"), end);
        }
    }

    /** Finish was pressed, so an alert that is still showing has been answered. */
    static void answered(Context c) {
        c.getSystemService(NotificationManager.class).cancel(ALERT);
    }

    private static String text(JSONObject run, String key) {
        JSONArray ph = run.optJSONArray("ph");
        JSONObject p = ph == null ? null : ph.optJSONObject(0);
        return p == null || p.isNull(key) || p.optString(key).isEmpty() ? null : p.optString(key);
    }

    private static PendingIntent broadcast(Context c, String action) {
        return PendingIntent.getBroadcast(c, 0, new Intent(c, WidgetReceiver.class).setAction(action), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void channels(Context c) {
        NotificationManager all = c.getSystemService(NotificationManager.class);
        NotificationChannel live = new NotificationChannel(CHANNEL, "Live timer", NotificationManager.IMPORTANCE_DEFAULT);
        live.setDescription("The running session, with Pause and Finish");
        live.setSound(null, null);
        live.enableVibration(false);
        live.setShowBadge(false);
        all.createNotificationChannel(live);
        all.createNotificationChannel(new NotificationChannel(ALERTS, "Sessions and reminders", NotificationManager.IMPORTANCE_HIGH));
    }

    private Live() {}
}
