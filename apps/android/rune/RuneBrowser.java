package local.mygent.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.ViewGroup;
import android.webkit.*;
import android.widget.*;
import java.net.URI;

/** A personal HTTPS view. No native message bridge, file chooser, or device permissions. */
public final class RuneBrowser extends Activity {
    private WebView web;
    private static boolean isolated;

    static boolean safe(String url) {
        if (url == null || url.length() > 4096) return false;
        try {
            URI uri = URI.create(url);
            return "https".equals(uri.getScheme()) && uri.getHost() != null && uri.getUserInfo() == null;
        } catch (IllegalArgumentException e) { return false; }
    }

    private void action(LinearLayout row, String label, Runnable run) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setOnClickListener(v -> run.run());
        row.addView(b, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        String start = getIntent().getStringExtra("page");
        if (!safe(start)) { finish(); return; }
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setFitsSystemWindows(true);
        LinearLayout row = new LinearLayout(this);
        TextView origin = new TextView(this);
        origin.setPadding(16, 12, 16, 12);
        origin.setText(Uri.parse(start).getHost());
        if (!isolated) {
            WebView.setDataDirectorySuffix("sites");
            isolated = true;
        }
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setDownloadListener((url, userAgent, disposition, mime, size) ->
                Toast.makeText(this, "Use the system browser for downloads.", Toast.LENGTH_SHORT).show());
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                return request.isForMainFrame() && !safe(request.getUrl().toString());
            }
            @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) {
                if (!safe(url)) { v.stopLoading(); finish(); return; }
                origin.setText(Uri.parse(url).getAuthority());
            }
        });
        action(row, "Back", () -> { if (web.canGoBack()) web.goBack(); else finish(); });
        action(row, "Next", () -> { if (web.canGoForward()) web.goForward(); });
        action(row, "Reload", web::reload);
        action(row, "External", () -> {
            String url = web.getUrl();
            if (!safe(url)) return;
            try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
            catch (ActivityNotFoundException e) {
                Toast.makeText(this, "No system browser.", Toast.LENGTH_SHORT).show();
            }
        });
        action(row, "Close", this::finish);
        root.addView(row);
        root.addView(origin);
        root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(root);
        if (state == null || web.restoreState(state) == null) web.loadUrl(start);
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (web != null) web.saveState(out);
    }

    @Override protected void onDestroy() {
        if (web != null) {
            ((ViewGroup) web.getParent()).removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
