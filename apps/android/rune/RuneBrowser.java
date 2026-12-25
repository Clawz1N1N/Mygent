package local.mygent.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.webkit.*;
import android.widget.*;
import static local.mygent.app.RuneRoute.safe;

/** A personal HTTPS view. No native message bridge, file chooser, or device permissions. */
public final class RuneBrowser extends Activity {
    private WebView web;
    private static boolean isolated;
    private LinearLayout findBar;
    private EditText query;
    private TextView count;

    private void action(LinearLayout row, String label, Runnable run) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setOnClickListener(v -> run.run());
        row.addView(b, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
    }

    private void find() {
        String value = query.getText().toString();
        if (value.isEmpty()) {
            web.clearMatches();
            count.setText("");
        } else web.findAllAsync(value);
    }

    private void dismissFind() {
        findBar.setVisibility(View.GONE);
        web.clearMatches();
        query.setText("");
        count.setText("");
        query.clearFocus();
        getSystemService(android.view.inputmethod.InputMethodManager.class)
                .hideSoftInputFromWindow(query.getWindowToken(), 0);
    }

    private void addSearch(LinearLayout root) {
        findBar = new LinearLayout(this);
        findBar.setOrientation(LinearLayout.VERTICAL);
        findBar.setVisibility(View.GONE);
        LinearLayout top = new LinearLayout(this);
        query = new EditText(this);
        query.setSingleLine(true);
        query.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        query.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        query.setHint("Find on page");
        query.setImeOptions(EditorInfo.IME_ACTION_SEARCH | EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        query.setOnEditorActionListener((field, action, event) -> {
            if (action != EditorInfo.IME_ACTION_SEARCH) return false;
            find();
            return true;
        });
        top.addView(query, new LinearLayout.LayoutParams(0, -2, 1));
        count = new TextView(this);
        count.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        top.addView(count);
        findBar.addView(top);
        LinearLayout controls = new LinearLayout(this);
        action(controls, "Search", this::find);
        action(controls, "Previous", () -> web.findNext(false));
        action(controls, "Next", () -> web.findNext(true));
        action(controls, "Done", this::dismissFind);
        findBar.addView(controls);
        root.addView(findBar);
        web.setFindListener((i, n, done) -> {
            if (done && findBar.getVisibility() == View.VISIBLE && query.length() > 0) count.setText(n == 0 ? "No results" : (i + 1) + " / " + n);
        });
    }

    private void address() {
        EditText url = new EditText(this);
        url.setSingleLine(true);
        url.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        url.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        url.setText(web.getUrl());
        url.selectAll();
        android.app.AlertDialog dialog = new android.app.AlertDialog.Builder(this)
                .setTitle("HTTPS address").setView(url)
                .setNegativeButton("Cancel", null).setPositiveButton("Go", null).show();
        dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String target = url.getText().toString().trim();
            if (!target.contains(":")) target = "https://" + target;
            if (!safe(target)) { url.setError("Use an HTTPS URL without credentials."); return; }
            dialog.dismiss();
            web.loadUrl(target);
        });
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
        origin.setOnClickListener(v -> address());
        origin.setTooltipText("Edit address");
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
                if (findBar.getVisibility() == View.VISIBLE) dismissFind();
            }
            @Override public void onPageFinished(WebView v, String url) {
                if (safe(v.getUrl())) origin.setText(Uri.parse(v.getUrl()).getAuthority());
            }
        });
        action(row, "Back", this::back);
        action(row, "Next", () -> { if (web.canGoForward()) web.goForward(); });
        action(row, "Reload", web::reload);
        action(row, "Find", () -> {
            findBar.setVisibility(View.VISIBLE);
            query.requestFocus();
            getSystemService(android.view.inputmethod.InputMethodManager.class)
                    .showSoftInput(query, 0);
        });
        LinearLayout location = new LinearLayout(this);
        location.addView(origin, new LinearLayout.LayoutParams(0, -2, 2));
        action(location, "External", () -> {
            String url = web.getUrl();
            if (!safe(url)) return;
            try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
            catch (ActivityNotFoundException e) {
                Toast.makeText(this, "No system browser.", Toast.LENGTH_SHORT).show();
            }
        });
        action(row, "Close", this::finish);
        root.addView(row);
        root.addView(location);
        addSearch(root);
        root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(root);
        if (android.os.Build.VERSION.SDK_INT >= 33) Api33.register(this);
        if (state == null || web.restoreState(state) == null) web.loadUrl(start);
        else if (safe(web.getUrl())) origin.setText(Uri.parse(web.getUrl()).getAuthority());
    }

    private void back() {
        if (findBar != null && findBar.getVisibility() == View.VISIBLE) dismissFind();
        else if (web != null && web.canGoBack()) web.goBack();
        else finish();
    }

    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() { back(); }

    // Keep the callback interface out of the class loaded on Android 12.
    @android.annotation.TargetApi(33)
    private static final class Api33 {
        static void register(RuneBrowser activity) {
            activity.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, activity::back);
        }
    }

    @Override protected void onPause() {
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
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
