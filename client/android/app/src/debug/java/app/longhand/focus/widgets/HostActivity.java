package app.longhand.focus.widgets;

import android.app.Activity;
import android.appwidget.*;
import android.content.ComponentName;
import android.os.Bundle;
import android.util.SizeF;
import android.widget.FrameLayout;
import java.nio.file.Files;
import java.util.ArrayList;

public class HostActivity extends Activity {
    AppWidgetHost host;
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        try {
            java.io.File f = new java.io.File(getFilesDir(), "snap.json");
            if (f.exists()) Store.save(this, new String(Files.readAllBytes(f.toPath()), "UTF-8"));
        } catch (Exception e) { throw new RuntimeException(e); }
        host = new AppWidgetHost(this, 7);
        host.deleteHost();
        AppWidgetManager m = AppWidgetManager.getInstance(this);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(getIntent().getBooleanExtra("lightbg", false) ? 0xFFBBC8DD : 0xFF02040F);
        setContentView(root);
        float d = getResources().getDisplayMetrics().density;
        for (String spec : getIntent().getStringExtra("w").split(";")) {
            String[] p = spec.split(",");
            Class<?> k;
            try { k = Class.forName("app.longhand.focus.widgets." + p[0]); } catch (Exception e) { throw new RuntimeException(e); }
            int x = Integer.parseInt(p[1]), y = Integer.parseInt(p[2]), w = Integer.parseInt(p[3]), h = Integer.parseInt(p[4]);
            int id = host.allocateAppWidgetId();
            if (!m.bindAppWidgetIdIfAllowed(id, new ComponentName(this, k))) throw new RuntimeException("bind");
            Bundle o = new Bundle();
            o.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, w);
            o.putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, w);
            o.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, h);
            o.putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, h);
            ArrayList<SizeF> s = new ArrayList<>();
            s.add(new SizeF(w, h));
            o.putParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES, s);
            AppWidgetHostView v = host.createView(this, id, m.getAppWidgetInfo(id));
            v.setPadding(0, 0, 0, 0);
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams((int) (w * d), (int) (h * d));
            lp.leftMargin = (int) (x * d);
            lp.topMargin = (int) (y * d);
            root.addView(v, lp);
            m.updateAppWidgetOptions(id, o);
        }
        host.startListening();
        Widgets.updateAll(this);
        String previews = getIntent().getStringExtra("save");
        if (previews != null) root.postDelayed(() -> {
            for (int i = 0; i < root.getChildCount(); i++) {
                android.view.View v = root.getChildAt(i);
                android.graphics.Bitmap full = android.graphics.Bitmap.createBitmap(v.getWidth(), v.getHeight(), android.graphics.Bitmap.Config.ARGB_8888);
                v.draw(new android.graphics.Canvas(full));
                android.graphics.Bitmap small = android.graphics.Bitmap.createScaledBitmap(full, Math.min(480, v.getWidth()), Math.min(480, v.getWidth()) * v.getHeight() / v.getWidth(), true);
                try (java.io.FileOutputStream o = new java.io.FileOutputStream(new java.io.File(getFilesDir(), "preview" + i + ".png"))) {
                    small.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, o);
                } catch (Exception e) { throw new RuntimeException(e); }
            }
        }, 1500);
    }
}
