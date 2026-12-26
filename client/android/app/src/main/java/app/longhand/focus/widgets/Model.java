package app.longhand.focus.widgets;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;

/** The snapshot as it reads right now: an earlier day's plan is dropped, the running session is added in. */
final class Model {

    final long now = System.currentTimeMillis();
    final int minute = Store.minuteOfDay(now);
    final boolean stale;
    final boolean light;
    final boolean h12;
    /** null when nothing is running */
    final JSONObject run;
    final boolean finished;
    /** Whether the live notification is turned on in the app */
    final boolean live;
    final int goal;
    final int focused;
    final int left;
    final int streak;
    final int best;
    final JSONArray items;
    final JSONArray routines;
    /** null when there is nothing coming */
    final JSONObject next;
    /** 16 weeks of 7 minutes, Sunday first; -1 is still ahead */
    final int[] heat = new int[112];
    final int heatDay;

    Model(JSONObject s) {
        try {
            Store.roll(s, now);
        } catch (org.json.JSONException ignored) {
            // a malformed part: the session stays where it is
        }
        live = s.optBoolean("live", true);
        String day = s.optString("day");
        stale = !Store.today(now).equals(day);
        light = s.optBoolean("light");
        h12 = s.optBoolean("h12");
        JSONObject r = s.optJSONObject("run");
        boolean done = r != null && !r.optBoolean("paused") && !r.isNull("end") && now >= r.optLong("end");
        // A session that ended on an earlier day is history.
        if (done && !Store.today(r.optLong("end")).equals(Store.today(now))) r = null;
        run = r;
        finished = done && r != null;
        int extra = run != null && !stale && Store.counts(run) ? (int) (Store.elapsed(run, now) / 60) : 0;
        // only a session is planned work, so only it eats into what is left
        int planned = run != null && run.optString("mode").equals("session") ? extra : 0;
        goal = s.optInt("goal");
        focused = stale ? 0 : s.optInt("focused") + extra;
        left = stale ? 0 : Math.max(0, s.optInt("left") - planned);
        streak = s.optInt("streak");
        best = s.optInt("best");
        items = stale || s.optJSONArray("items") == null ? new JSONArray() : s.optJSONArray("items");
        routines = stale || s.optJSONArray("rts") == null ? new JSONArray() : s.optJSONArray("rts");
        next = stale ? null : upcoming(s.optJSONObject("next"));

        JSONArray h = s.optJSONArray("heat");
        int at = s.optInt("heatDay", -1);
        if (h == null || h.length() != 112 || at < 0) {
            // no history yet: today's place in the week, the rest of the week ahead
            at = 105 + Calendar.getInstance().get(Calendar.DAY_OF_WEEK) - 1;
            for (int i = 0; i < 112; i++) heat[i] = i > at ? -1 : 0;
        } else {
            // Move the grid on by the days that have passed since the snapshot.
            int to = at + daysSince(day);
            int shift = 0;
            while (to - shift >= 112) shift += 7;
            for (int i = 0; i < 112; i++) heat[i] = i + shift < 112 ? h.optInt(i + shift) : -1;
            for (int i = Math.max(0, at - shift + 1); i <= to - shift; i++) heat[i] = 0;
            at = to - shift;
        }
        heatDay = at;
    }

    private JSONObject upcoming(JSONObject n) {
        if (n == null || !n.optBoolean("today")) return n;
        for (int i = 0; i < items.length(); i++) {
            JSONObject it = items.optJSONObject(i);
            if (it.optInt("s") != n.optInt("s") || !it.optString("n").equals(n.optString("n"))) continue;
            if (!it.optString("st").equals("done") && it.optInt("s") + it.optInt("d") > minute) return n;
            for (int j = i + 1; j < items.length(); j++) {
                JSONObject o = items.optJSONObject(j);
                if (o.optString("st").equals("done") || o.optInt("s") + o.optInt("d") <= minute) continue;
                try {
                    return new JSONObject().put("n", o.optString("n")).put("s", o.optInt("s")).put("today", true);
                } catch (org.json.JSONException e) {
                    return null;
                }
            }
            return null;
        }
        return n;
    }

    private int daysSince(String day) {
        try {
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
            f.setTimeZone(TimeZone.getTimeZone("UTC"));
            long d = f.parse(Store.today(now)).getTime() - f.parse(day).getTime();
            return (int) Math.max(0, Math.min(1000, d / 86400000L));
        } catch (java.text.ParseException e) {
            return 0;
        }
    }

    /** 185 is "3h 5m" */
    static String dur(int min) {
        int h = min / 60, m = min % 60;
        return h == 0 ? m + "m" : h + "h" + (m == 0 ? "" : "\u00a0" + m + "m");
    }

    String time(int minutes) {
        int h = minutes / 60 % 24, m = minutes % 60;
        if (!h12) return String.format(Locale.US, "%02d:%02d", h, m);
        return String.format(Locale.US, "%d:%02d %s", (h + 11) % 12 + 1, m, h < 12 ? "AM" : "PM");
    }

    String clock(long ms) {
        return new SimpleDateFormat(h12 ? "h:mm a" : "HH:mm", Locale.US).format(new Date(ms));
    }
}
