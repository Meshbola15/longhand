package app.longhand.focus.widgets;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ContentResolver;
import android.content.Intent;
import android.media.AudioAttributes;
import android.net.Uri;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;
import org.json.JSONException;
import org.json.JSONObject;

/** The page's side of the widgets and the live timer: update(), take(), alarm(), live(), liveSettings() and the "command" event. */
@CapacitorPlugin(name = "LonghandWidgets")
public class LonghandWidgetsPlugin extends Plugin {

    private static WeakReference<LonghandWidgetsPlugin> alive = new WeakReference<>(null);

    @Override
    public void load() {
        alive = new WeakReference<>(this);
        // opened from a widget while the app was not running
        receive(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        receive(intent);
    }

    @Override
    protected void handleOnDestroy() {
        if (alive.get() == this) alive.clear();
    }

    /** Queues the command a widget opened the app with, once. */
    private void receive(Intent intent) {
        if (intent == null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        String text = intent.getStringExtra(Widgets.EXTRA);
        if (text == null) return;
        intent.removeExtra(Widgets.EXTRA);
        try {
            JSONObject cmd = new JSONObject(text);
            String a = cmd.optString("a");
            // the activity is open to other apps, so only what a widget opens it with is accepted
            if (!a.equals("open") && !a.equals("start")) return;
            Store.command(getContext(), cmd);
        } catch (JSONException e) {
            return;
        }
        notifyListeners("command", new JSObject());
    }

    /** Tells the page to look, and whether there is one. */
    static boolean announce() {
        LonghandWidgetsPlugin p = alive.get();
        if (p != null) p.notifyListeners("command", new JSObject());
        return p != null;
    }

    @PluginMethod
    public void update(PluginCall call) {
        String json = call.getString("json");
        if (json == null) {
            call.reject("json is missing");
            return;
        }
        Live.ring(getContext()); // the page may move on to the next round just before the alarm for this one
        Store.save(getContext(), json);
        Widgets.updateAll(getContext());
        call.resolve();
    }

    /** Whether the phone lets the live timer show. */
    @PluginMethod
    public void live(PluginCall call) {
        JSObject out = new JSObject();
        out.put("ok", Live.allowed(getContext()));
        call.resolve(out);
    }

    /** Opens the phone's own notification settings for the app. */
    @PluginMethod
    public void liveSettings(PluginCall call) {
        getActivity().startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName()));
        call.resolve();
    }

    @PluginMethod
    public void take(PluginCall call) {
        JSObject out = new JSObject();
        out.put("json", Store.take(getContext()));
        call.resolve(out);
    }

    /**
     * Makes the channel task alarms ring on, playing the chosen song at the phone's alarm volume. The notifications
     * plugin can only make channels that use the notification volume. Android fixes a channel's sound when it is made,
     * so each song has its own, and the ones for other songs are removed.
     */
    @PluginMethod
    public void alarm(PluginCall call) {
        String song = call.getString("song", "daybreak");
        int file = song.matches("[a-z]+") ? getContext().getResources().getIdentifier("alarm_" + song, "raw", getContext().getPackageName()) : 0;
        if (file == 0) {
            call.reject("There is no song called " + song);
            return;
        }
        NotificationManager all = getContext().getSystemService(NotificationManager.class);
        String id = "alarm-" + song;
        for (NotificationChannel c : all.getNotificationChannels()) {
            if (c.getId().startsWith("alarm") && !c.getId().equals(id)) all.deleteNotificationChannel(c.getId());
        }
        NotificationChannel c = new NotificationChannel(id, "Task alarms", NotificationManager.IMPORTANCE_HIGH);
        Uri ring = Uri.parse(ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + getContext().getPackageName() + "/raw/alarm_" + song);
        c.setSound(ring, new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        c.enableVibration(true);
        c.setVibrationPattern(new long[] { 0, 400, 200, 400, 1000, 400, 200, 400, 1000, 400, 200, 400 });
        all.createNotificationChannel(c);
        call.resolve();
    }
}
