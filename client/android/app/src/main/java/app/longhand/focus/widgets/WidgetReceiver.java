package app.longhand.focus.widgets;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import org.json.JSONException;
import org.json.JSONObject;

/** Button presses, the refresh and end alarms, a restart of the phone, and changes of the clock. */
public class WidgetReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (Widgets.HIDE.equals(intent.getAction())) {
            Store.hide(context, true);
            return;
        }
        if (Widgets.COMMAND.equals(intent.getAction())) {
            String cmd = intent.getStringExtra(Widgets.EXTRA);
            if (cmd == null) return;
            try {
                JSONObject o = new JSONObject(cmd);
                Store.command(context, o);
                if (o.optString("a").equals("finish")) Live.answered(context);
            } catch (JSONException e) {
                return;
            }
        }
        Widgets.updateAll(context);
        if ((Widgets.COMMAND.equals(intent.getAction()) || Widgets.END.equals(intent.getAction())) && LonghandWidgetsPlugin.announce()) {
            // Android may freeze the app again as soon as this returns, so the page gets a moment to catch up
            PendingResult wait = goAsync();
            new Handler(Looper.getMainLooper()).postDelayed(wait::finish, 2500);
        }
    }
}
