package local.mygent.app;

import android.content.Intent;
import android.net.Uri;
import dev.rune.RuneActivity;

/** Handle only Rune's outbound UI requests. These routes have no intent filters. */
public final class RuneHost extends RuneActivity {
    @Override public void startActivity(Intent intent) {
        Uri uri = intent.getData();
        if (Intent.ACTION_VIEW.equals(intent.getAction()) && uri != null &&
                "https".equals(uri.getScheme()) && "mygent.invalid".equals(uri.getAuthority())) {
            if ("/workspace".equals(uri.getPath())) {
                super.startActivity(new Intent(this, MainActivity.class));
                return;
            }
            if ("/view".equals(uri.getPath())) {
                String url = uri.getEncodedFragment();
                if (RuneBrowser.safe(url)) {
                    super.startActivity(new Intent(this, RuneBrowser.class).putExtra("page", url));
                }
                return;
            }
        }
        super.startActivity(intent);
    }
}
