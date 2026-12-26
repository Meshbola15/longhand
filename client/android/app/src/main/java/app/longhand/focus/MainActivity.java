package app.longhand.focus;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import app.longhand.focus.widgets.LonghandWidgetsPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(LonghandWidgetsPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
