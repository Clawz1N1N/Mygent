package local.mygent.app;

import android.content.Intent;
import dev.rune.RuneActivity;

/** Handle only Rune's outbound UI requests. These routes have no intent filters. */
public final class RuneHost extends RuneActivity {
    @Override public void startActivity(Intent intent) {
        if (!Intent.ACTION_VIEW.equals(intent.getAction())) {
            super.startActivity(intent);
            return;
        }
        RuneRoute route = RuneRoute.parse(intent.getDataString());
        switch (route.target()) {
            case WORKSPACE -> super.startActivity(new Intent(this, MainActivity.class));
            case TESTS -> {
                Intent tests = new Intent(this, RuneTests.class);
                if (route.page() != null) tests.putExtra("reviewTicket", Long.parseUnsignedLong(route.page(), 16));
                super.startActivity(tests);
            }
            case PAGE -> super.startActivity(new Intent(this, RuneBrowser.class).putExtra("page", route.page()));
            case EXTERNAL -> super.startActivity(intent);
            case DROP -> { }
        }
    }
}
