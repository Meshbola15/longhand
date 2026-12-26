package app.longhand.focus.widgets;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import app.longhand.focus.R;
import org.json.JSONArray;
import org.json.JSONObject;

/** The pictures, drawn in the design's own units and scaled to the widget's size and density. */
final class Draw {

    private final Context context;
    private final float density;
    final boolean light;
    final int text;
    final int text2;
    final int accent;

    Draw(Context context, boolean light) {
        this.context = context;
        this.light = light;
        density = context.getResources().getDisplayMetrics().density;
        text = light ? 0xFF17120F : 0xFFFFFFFF;
        text2 = light ? 0xC217120F : 0xD6FFFFFF;
        accent = light ? 0xFFE8590C : 0xFFFF9F2E;
    }

    /** white in the dark theme, ink in the light one */
    private int tone(float alpha) {
        return (Math.round(alpha * 255) << 24) | (text & 0xFFFFFF);
    }

    private Bitmap bitmap(float wDp, float hDp, float scale) {
        return Bitmap.createBitmap(Math.max(1, Math.round(wDp * scale)), Math.max(1, Math.round(hDp * scale)), Bitmap.Config.ARGB_8888);
    }

    private static Paint paint(int color) {
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setColor(color);
        return p;
    }

    private static Paint stroke(int color, float width) {
        Paint p = paint(color);
        p.setStyle(Paint.Style.STROKE);
        p.setStrokeWidth(width);
        p.setStrokeCap(Paint.Cap.ROUND);
        return p;
    }

    private Paint words(int color, float size, int font, float tracking) {
        Paint p = paint(color);
        Typeface t = context.getResources().getFont(font);
        p.setTypeface(t);
        p.setTextSize(size);
        p.setLetterSpacing(tracking);
        p.setFontFeatureSettings("tnum");
        p.setTextAlign(Paint.Align.CENTER);
        return p;
    }

    /** The night sky (or morning, in the light theme) with its thin lit rim. */
    Bitmap card(float w, float h, float radius) {
        // A smooth gradient needs few pixels, which keeps the update well inside the RemoteViews limit.
        float s = Math.min(density, 1.6f);
        Bitmap b = bitmap(w, h, s);
        Canvas c = new Canvas(b);
        c.scale(s, s);
        RectF all = new RectF(0, 0, w, h);
        Paint p = paint(0xFF000000);
        p.setDither(true);
        p.setShader(new LinearGradient(0, 0, w * 0.14f, h,
            light ? new int[] { 0xFFF6F3FA, 0xFFDDE8FF, 0xFFB5D4FF, 0xFF93C6FF } : new int[] { 0xFF07103A, 0xFF081D63, 0xFF0B2E86, 0xFF17418F },
            new float[] { 0, 0.3f, 0.66f, 1 }, Shader.TileMode.CLAMP));
        c.drawRoundRect(all, radius, radius, p);
        patch(c, all, radius, w * 0.96f, h * 0.76f, w * 0.75f, h * 0.55f, light ? 0x99A8D8FF : 0x523C78D8);
        patch(c, all, radius, 0, h * 0.62f, w * 0.7f, h * 0.55f, light ? 0x80A8BAFF : 0x4D1B46C8);
        patch(c, all, radius, w * 0.1f, 0, w * 0.75f, h * 0.45f, light ? 0xCCFFE2E6 : 0x73040824);

        int hi = light ? 0xF2FFFFFF : 0x80FFFFFF, lo = light ? 0x73FFFFFF : 0x1FFFFFFF, mid = light ? 0x40FFFFFF : 0x0AFFFFFF;
        Paint rim = stroke(0xFF000000, 1.2f);
        rim.setShader(new LinearGradient(0, 0, w, h, new int[] { hi, lo, mid, lo, hi }, new float[] { 0, 0.26f, 0.48f, 0.74f, 1 }, Shader.TileMode.CLAMP));
        c.drawRoundRect(new RectF(0.6f, 0.6f, w - 0.6f, h - 0.6f), radius - 0.6f, radius - 0.6f, rim);
        return b;
    }

    private void patch(Canvas c, RectF all, float radius, float x, float y, float rx, float ry, int color) {
        RadialGradient g = new RadialGradient(0, 0, 1, color, color & 0x00FFFFFF, Shader.TileMode.CLAMP);
        Matrix m = new Matrix();
        m.setScale(rx, ry);
        m.postTranslate(x, y);
        g.setLocalMatrix(m);
        Paint p = paint(0xFF000000);
        p.setShader(g);
        p.setDither(true);
        c.drawRoundRect(all, radius, radius, p);
    }

    /** 41 ticks: the ones passed stand tall, the needle is now. progress < 0 means nothing is running. */
    Bitmap ruler(float w, float progress, boolean openEnded) {
        Bitmap b = bitmap(w, 22, density);
        Canvas c = new Canvas(b);
        c.scale(density, density);
        int needle = progress < 0 ? -1 : Math.round(Math.min(1, progress) * 40);
        float x = 0, gap = (w - 40 * 2 - 4) / 40f;
        for (int i = 0; i <= 40; i++) {
            boolean n = i == needle && !openEnded;
            boolean passed = openEnded || i < needle;
            float width = n ? 4 : 2, height = n ? 22 : passed ? 16 : 10;
            if (needle < 0 && !openEnded) width = 2;
            c.drawRoundRect(new RectF(x, 11 - height / 2, x + width, 11 + height / 2), 1, 1, paint(n ? accent : passed ? text : tone(light ? 0.16f : 0.26f)));
            x += width + gap;
        }
        return b;
    }

    /** Focused today as a ring of the day's goal, with the time inside. */
    Bitmap ring(float size, int focused, int goal) {
        Bitmap b = bitmap(size, size, density);
        Canvas c = new Canvas(b);
        c.scale(density * size / 110, density * size / 110);
        RectF r = new RectF(9, 9, 101, 101);
        c.drawArc(r, 0, 360, false, stroke(tone(light ? 0.16f : 0.26f), 13));
        float share = goal > 0 ? Math.min(1, focused / (float) goal) : focused > 0 ? 1 : 0;
        if (share > 0) c.drawArc(r, -90, share * 360, false, stroke(accent, 13));
        fit(c, Model.dur(focused), 55, 55 + 6.8f, 62, words(text, 19, R.font.inter_bold, -0.03f));
        return b;
    }

    private static void fit(Canvas c, String s, float x, float y, float max, Paint p) {
        float w = p.measureText(s);
        if (w > max) p.setTextSize(p.getTextSize() * max / w);
        c.drawText(s, x, y, p);
    }

    /** Two rows of seven: the days of the streak, today's in orange. */
    Bitmap streak(int days, float w) {
        Bitmap b = bitmap(w, w * 27 / 112, density);
        Canvas c = new Canvas(b);
        c.scale(density * w / 112, density * w / 112);
        int lit = Math.min(14, days);
        for (int i = 0; i < 14; i++) {
            int color = i == lit - 1 ? accent : i < lit ? text : tone(light ? 0.16f : 0.26f);
            c.drawCircle(5 + (i % 7) * 17, 5 + (i / 7) * 17, 5, paint(color));
        }
        return b;
    }

    /** Sixteen weeks, a dot a day, bigger for more minutes. */
    Bitmap heat(float w, float h, Model m) {
        Bitmap b = bitmap(w, h, density);
        Canvas c = new Canvas(b);
        c.scale(density, density);
        float cw = w / 16, ch = h / 7;
        float k = Math.max(0.6f, Math.min(1.35f, Math.min(cw / 20.5f, ch / 12f)));
        for (int i = 0; i < 112; i++) {
            int v = m.heat[i];
            boolean today = i == m.heatDay;
            float d = v > 0 ? 4 + Math.min(v, 300) / 300f * 8 : today ? 6 : 3;
            int color = today ? accent : v > 0 ? text : tone(light ? 0.16f : 0.26f);
            c.drawCircle(cw * (i / 7 + 0.5f), ch * (i % 7 + 0.5f), d * k / 2, paint(color));
        }
        return b;
    }

    /** The day on a twelve hour dial. The red hand is a system AnalogClock laid over it. */
    Bitmap dial(float size, Model m) {
        float scale = Math.min(density, 820 / size);
        Bitmap b = bitmap(size, size, scale);
        Canvas c = new Canvas(b);
        c.scale(scale * size / 332, scale * size / 332);
        c.drawCircle(166, 166, 148, stroke(light ? 0x1417120F : 0x3D000000, 32));
        c.drawCircle(166, 166, 108, stroke(0xFFFBF9F7, 42));
        for (int i = 0; i < 60; i++) {
            boolean hour = i % 5 == 0;
            double a = i / 60.0 * Math.PI * 2;
            float r = hour ? 116 : 121;
            c.drawLine(166 + (float) Math.sin(a) * 126, 166 - (float) Math.cos(a) * 126, 166 + (float) Math.sin(a) * r, 166 - (float) Math.cos(a) * r,
                stroke(hour ? 0xFF141110 : 0x8C141110, hour ? 2.2f : 1.1f));
        }
        Paint num = words(0xFF141110, 14, R.font.inter_semibold, -0.012f);
        for (int i = 0; i < 12; i++) {
            double a = i / 12.0 * Math.PI * 2;
            c.drawText(String.valueOf(i == 0 ? 12 : i), 166 + (float) Math.sin(a) * 101, 171 - (float) Math.cos(a) * 101, num);
        }
        // the current task goes on last, so a neighbour never covers it
        for (int pass = 0; pass < 2; pass++) {
            for (int i = 0; i < m.items.length(); i++) {
                JSONObject it = m.items.optJSONObject(i);
                int s = it.optInt("s"), d = it.optInt("d");
                boolean done = it.optString("st").equals("done");
                boolean cur = !done && (it.optString("st").equals("cur") || (m.minute >= s && m.minute < s + d));
                if (cur != (pass == 1)) continue;
                float from = (s + 5) / 2f - 90, sweep = Math.max(1, d - 10) / 2f;
                int color = cur ? text : done ? tone(light ? 0.14f : 0.26f) : tone(light ? 0.3f : 0.34f);
                c.drawArc(new RectF(18, 18, 314, 314), from, Math.min(sweep, 350), false, stroke(color, 22));
            }
        }
        boolean free = m.items.length() == 0;
        c.drawText(free ? "Free" : Model.dur(m.left), 166, 168, words(text, 30, R.font.inter_bold, -0.035f));
        c.drawText(free ? "Nothing planned yet" : "of work left", 166, 191, words(text2, 14, R.font.inter_regular, -0.012f));
        return b;
    }

    /** One orbit per routine: the last four weeks round it, today at the top. */
    Bitmap orbits(float size, JSONArray routines) {
        Bitmap b = bitmap(size, size, density);
        Canvas c = new Canvas(b);
        c.scale(density * size / 140, density * size / 140);
        // Five fit: show the first unfinished ones, with the finished just before them.
        int n = routines.length(), first = 0;
        while (first < n - 5 && routines.optJSONObject(first).optBoolean("done")) first++;
        int shown = n == 0 ? 3 : Math.min(5, n);
        if (n > 0) c.drawLine(70, 2, 70, 52, stroke(0xFFF0620A, 2));
        for (int i = 0; i < shown; i++) {
            float r = n == 0 ? 34 + i * 15 : 24 + i * 10;
            RectF box = new RectF(70 - r, 70 - r, 70 + r, 70 + r);
            c.drawCircle(70, 70, r, stroke(tone(light ? 0.14f : 0.26f), 1));
            if (n == 0) continue;
            JSONObject routine = routines.optJSONObject(first + i);
            String h = routine.optString("h");
            Paint arc = stroke(text, 5);
            // k runs round the ring from four weeks ago to yesterday; a day not planned does not break a run
            int from = -1, to = -1;
            for (int k = 0; k <= 27; k++) {
                int ago = 27 - k;
                char v = k == 27 || ago >= h.length() ? '0' : h.charAt(ago);
                if (v == '-') continue;
                if (v == '1') {
                    if (from < 0) from = k;
                    to = k;
                } else if (from >= 0) {
                    c.drawArc(box, (from + 1) / 28f * 360 - 90, Math.max(0.1f, (to - from) / 28f * 360), false, arc);
                    from = -1;
                }
            }
            if (routine.optBoolean("done")) {
                c.drawCircle(70, 70 - r, 4.6f, paint(accent));
            } else {
                c.drawCircle(70, 70 - r, 4, paint(light ? 0xFFEEF2FF : 0xFF0A1C50));
                c.drawCircle(70, 70 - r, 4, stroke(text, 1.5f));
            }
        }
        return b;
    }
}
