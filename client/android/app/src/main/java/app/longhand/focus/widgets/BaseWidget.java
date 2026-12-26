package app.longhand.focus.widgets;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.os.Bundle;

/** Each widget is its own class only so the picker can list it; they all draw from the same snapshot. */
public class BaseWidget extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        Widgets.updateAll(context);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        Widgets.updateAll(context);
    }

    @Override
    public void onDisabled(Context context) {
        Widgets.updateAll(context);
    }
}
