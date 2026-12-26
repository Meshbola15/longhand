package app.longhand.focus.widgets;

import android.content.Context;
import android.content.SharedPreferences;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The snapshot the page pushed, and the commands waiting for the page. */
final class Store {

    private static final Object LOCK = new Object();

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("longhand_widgets", Context.MODE_PRIVATE);
    }

    static void save(Context c, String json) {
        synchronized (LOCK) {
            prefs(c).edit().putString("snapshot", json).apply();
        }
    }

    /** Whether the live notification was swiped away during this session. */
    static boolean hidden(Context c) {
        return prefs(c).getBoolean("hidden", false);
    }

    static void hide(Context c, boolean on) {
        if (hidden(c) != on) prefs(c).edit().putBoolean("hidden", on).apply();
    }

    /** The end, in milliseconds, that was last announced. */
    static long rung(Context c) {
        return prefs(c).getLong("rung", 0);
    }

    static void rung(Context c, long at) {
        prefs(c).edit().putLong("rung", at).apply();
    }

    /**
     * Moves a pomodoro or a routine on to the part it is in now. The page does the same when it is open; the parts to
     * come are in `ph`, the running one first. The minutes of a part that has ended join today's total.
     */
    static void roll(JSONObject s, long now) throws JSONException {
        JSONObject run = s.optJSONObject("run");
        JSONArray ph = run == null ? null : run.optJSONArray("ph");
        while (ph != null && ph.length() > 1 && !run.optBoolean("paused") && !run.isNull("end") && now >= run.optLong("end")) {
            if (counts(run)) s.put("focused", s.optInt("focused") + run.optLong("total") / 60);
            ph.remove(0);
            JSONObject p = ph.getJSONObject(0);
            long start = run.optLong("end"), total = p.optLong("m");
            run.put("start", start).put("end", start + total * 1000).put("total", total).put("el", 0).put("brk", p.optBoolean("brk"));
            run.put("focus", run.optString("mode").equals("pomodoro") && !p.optBoolean("brk"));
        }
    }

    /** The stored snapshot, or an empty one before the app has ever pushed. */
    static JSONObject read(Context c) {
        try {
            return new JSONObject(prefs(c).getString("snapshot", "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    static String take(Context c) {
        synchronized (LOCK) {
            String q = prefs(c).getString("queue", "[]");
            prefs(c).edit().remove("queue").apply();
            return q;
        }
    }

    /** Queues a command and changes the snapshot at once, so the widgets answer the press. */
    static void command(Context c, JSONObject cmd) {
        synchronized (LOCK) {
            Live.ring(c); // before the press changes what is running
            try {
                long at = System.currentTimeMillis();
                cmd.put("at", at);
                JSONArray q = new JSONArray(prefs(c).getString("queue", "[]"));
                q.put(cmd);
                // If the app is not opened for a very long time, keep only the recent presses.
                while (q.length() > 100) q.remove(0);
                JSONObject s = read(c);
                roll(s, at);
                apply(s, cmd, at);
                prefs(c).edit().putString("queue", q.toString()).putString("snapshot", s.toString()).apply();
            } catch (JSONException ignored) {
                // a malformed snapshot: nothing sensible to change
            }
        }
    }

    private static void apply(JSONObject s, JSONObject cmd, long now) throws JSONException {
        String a = cmd.optString("a");
        JSONObject run = s.optJSONObject("run");
        if (a.equals("routine")) {
            JSONArray rts = s.optJSONArray("rts");
            for (int i = 0; rts != null && i < rts.length(); i++) {
                JSONObject r = rts.getJSONObject(i);
                if (!r.optString("id").equals(cmd.optString("id")) || !today(now).equals(s.optString("day"))) continue;
                r.put("done", true);
                String h = r.optString("h");
                if (h.length() > 0) r.put("h", "1" + h.substring(1));
            }
            return;
        }
        if (run == null) return;
        boolean paused = run.optBoolean("paused");
        if (a.equals("pause")) {
            if (paused) {
                long start = now - run.optLong("el") * 1000;
                run.put("start", start);
                if (!run.isNull("total")) run.put("end", start + run.optLong("total") * 1000);
            } else {
                run.put("el", elapsed(run, now));
            }
            run.put("paused", !paused);
        } else if (a.equals("more") && !run.isNull("total")) {
            run.put("total", run.optLong("total") + 300);
            JSONArray ph = run.optJSONArray("ph");
            if (ph != null && ph.length() > 0) ph.getJSONObject(0).put("m", run.optLong("total"));
            if (!run.isNull("end")) run.put("end", run.optLong("end") + 300000);
        } else if (a.equals("finish")) {
            if (counts(run)) {
                long min = elapsed(run, now) / 60;
                s.put("focused", s.optInt("focused") + min);
                if (run.optString("mode").equals("session")) s.put("left", Math.max(0, s.optInt("left") - min));
            }
            s.put("run", JSONObject.NULL);
        }
    }

    /** Seconds into the run, never past its length. */
    static long elapsed(JSONObject run, long now) {
        long el = run.optBoolean("paused") ? run.optLong("el") : Math.max(0, (now - run.optLong("start")) / 1000);
        return run.isNull("total") ? el : Math.min(el, run.optLong("total"));
    }

    static boolean counts(JSONObject run) {
        return run.optBoolean("focus");
    }

    static String today(long now) {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date(now));
    }

    static int minuteOfDay(long now) {
        Calendar k = Calendar.getInstance();
        k.setTimeInMillis(now);
        return k.get(Calendar.HOUR_OF_DAY) * 60 + k.get(Calendar.MINUTE);
    }
}
