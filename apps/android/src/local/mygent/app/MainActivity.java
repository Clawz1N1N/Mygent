package local.mygent.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.ActivityManager;
import android.graphics.Bitmap;
import android.media.projection.MediaProjectionManager;
import android.os.BatteryManager;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;
import android.widget.ImageView;
import org.json.JSONObject;
import org.json.JSONException;
import rikka.shizuku.Shizuku;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.WindowInsets;
import android.webkit.*;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Map;

public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final int OPEN = 1, SAVE = 2, CAPTURE = 3, FRAME = 4, MICROPHONE = 5;
    private static final int MAX_EXPORT = 16 * 1024 * 1024;
    private WebView web;
    private ValueCallback<Uri[]> picker;
    private PermissionRequest microphone;
    private byte[] pendingExport;
    private ModelDownloads models;
    private Bitmap pendingFrame;
    private boolean capturing, resumed;
    private static final int NOTIFICATIONS = 6, RUN_ALERTS = 73;
    RunNotifications runAlerts;
    private FolderBridge folders;
    private final AppUpdate updates = new AppUpdate(this);
    private boolean pendingRunPermission;
    private String checkSession, checkOutcome;
    private final PeerSession peers = new PeerSession();
    private final Handler peerTimer = new Handler(Looper.getMainLooper());
    private final Runnable peerExpiry = this::reconcilePeers;
    private volatile String peerStatus = "off";
    private final Shizuku.OnRequestPermissionResultListener permission = (code, result) ->
            notice("Shizuku · " + serviceState());

    @Override @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        runAlerts = new RunNotifications(this);
        folders = new FolderBridge(this);
        PeerService.owner = new java.lang.ref.WeakReference<>(this);
        models = ModelDownloads.get(this);
        Shizuku.addRequestPermissionResultListener(permission);
        FrameLayout root = new FrameLayout(this);
        web = new WebView(this);
        root.addView(web);
        getWindow().setDecorFitsSystemWindows(false);
        root.setOnApplyWindowInsetsListener((view, windowInsets) -> {
            Insets edges = windowInsets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
            return WindowInsets.CONSUMED;
        });
        setContentView(root);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUserAgentString(settings.getUserAgentString() + " MygentAndroid/1");
        web.setWebViewClient(new LocalClient());
        web.setWebChromeClient(new Documents());
        web.addJavascriptInterface(new Export(), "MygentAndroid");
        web.loadUrl("https://" + HOST + "/index.html");
    }

    private static boolean local(Uri uri) {
        return "https".equals(uri.getScheme()) && HOST.equals(uri.getEncodedAuthority());
    }

    private class LocalClient extends WebViewClient {
        @Override public void onPageStarted(WebView view, String url, Bitmap icon) {
            runAlerts.clear();
            folders.reset();
            clearCheck();
            reportLinks(0);
        }

        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return !request.isForMainFrame() || !local(request.getUrl())
                    || !"/index.html".equals(request.getUrl().getPath());
        }

        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (!local(uri)) {
                // Provider calls are HTTPS subrequests subject to CSP and browser CORS.
                if (!request.isForMainFrame() && "https".equals(uri.getScheme())) return null;
                return blocked();
            }
            String path = uri.getPath();
            if (!"GET".equals(request.getMethod()) || path == null
                    || !path.matches("/[A-Za-z0-9_./-]+") || path.contains("..")) return blocked();
            String mime = switch (path.substring(path.lastIndexOf('.') + 1)) {
                case "html" -> "text/html";
                case "js", "mjs" -> "text/javascript";
                case "css" -> "text/css";
                case "wasm" -> "application/wasm";
                case "json" -> "application/json";
                case "webmanifest" -> "application/manifest+json";
                case "svg" -> "image/svg+xml";
                case "png" -> "image/png";
                case "woff2" -> "font/woff2";
                case "txt" -> "text/plain";
                default -> null;
            };
            if (mime == null) return blocked();
            try {
                return new WebResourceResponse(mime, mime.startsWith("text/") ? "UTF-8" : null,
                        200, "OK", Map.of("X-Content-Type-Options", "nosniff",
                        "Content-Security-Policy", "frame-src 'none'; frame-ancestors 'none'",
                        "Cache-Control", "no-store"), getAssets().open(path.substring(1)));
            } catch (IOException missing) {
                return blocked();
            }
        }

        private WebResourceResponse blocked() {
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                    Map.of(), new ByteArrayInputStream(new byte[0]));
        }
    }

    private class Documents extends WebChromeClient {
        @Override public void onPermissionRequest(PermissionRequest request) {
            String[] resources = request.getResources();
            if (microphone != null || !resumed || !local(request.getOrigin()) || resources.length != 1
                    || !PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resources[0])) {
                request.deny();
                return;
            }
            microphone = request;
            if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)
                    == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                finishMicrophoneRequest();
            } else {
                requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO}, MICROPHONE);
            }
        }

        @Override public void onPermissionRequestCanceled(PermissionRequest request) {
            if (request == microphone) microphone = null;
        }

        @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                                    FileChooserParams params) {
            boolean multiple = params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
            if (picker != null || pendingExport != null ||
                    (!multiple && params.getMode() != FileChooserParams.MODE_OPEN)) return false;
            picker = callback;
            Intent open = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
            String[] types = params.getAcceptTypes();
            if (types.length > 0 && java.util.Arrays.stream(types).allMatch(t -> t.startsWith("image/"))) {
                open.setType("image/*").putExtra(Intent.EXTRA_MIME_TYPES, types);
            }
            try {
                startActivityForResult(open, OPEN);
            } catch (ActivityNotFoundException e) {
                picker = null;
                callback.onReceiveValue(null);
                notice("System file picker unavailable");
            }
            return true;
        }
    }

    private void finishMicrophoneRequest() {
        PermissionRequest request = microphone;
        microphone = null;
        if (request == null) return;
        if (!isFinishing() && !isDestroyed() && web.getUrl() != null && local(Uri.parse(web.getUrl()))
                && checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)
                == android.content.pm.PackageManager.PERMISSION_GRANTED) {
            request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        } else {
            request.deny();
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] grants) {
        super.onRequestPermissionsResult(code, names, grants);
        if (code == MICROPHONE) finishMicrophoneRequest();
        if (code == RUN_ALERTS && pendingRunPermission) {
            pendingRunPermission = false;
            runPermissionResult(grants.length > 0 && grants[0] == android.content.pm.PackageManager.PERMISSION_GRANTED);
        }
        if (code == NOTIFICATIONS) {
            boolean allowed = grants.length > 0 && grants[0] == android.content.pm.PackageManager.PERMISSION_GRANTED;
            savePeerSetting(this, allowed);
            if (!allowed) notice("Background connection off. Allow notifications in App settings.");
            reconcilePeers();
        }
    }

    boolean visibleForRun() {
        return resumed && !isFinishing() && !isDestroyed() && PeerService.owner.get() == this;
    }

    private boolean localRunPage() {
        if (isFinishing() || isDestroyed() || PeerService.owner.get() != this || web.getUrl() == null) return false;
        Uri uri = Uri.parse(web.getUrl());
        return local(uri) && "/index.html".equals(uri.getPath());
    }

    void stopRun(String id) {
        if (localRunPage()) {
            web.evaluateJavascript("window.dispatchEvent(new CustomEvent('mygent:activity-stop',"
                    + "{detail:{id:" + JSONObject.quote(id) + "}}))", null);
        }
    }

    void checkAvailabilityChanged() {
        if (localRunPage())
            web.evaluateJavascript("window.dispatchEvent(new Event('mygent:android-check'))", null);
    }

    private void clearCheck() {
        if (checkSession == null) return;
        checkSession = checkOutcome = null;
        TestActionService.cancelCheck();
    }

    private void deliverCheck(String id, String outcome) {
        if (!localRunPage()) return;
        web.evaluateJavascript("window.dispatchEvent(new CustomEvent('mygent:android-result',"
                + "{detail:{id:" + JSONObject.quote(id) + ",outcome:" + JSONObject.quote(outcome)
                + "}}))", null);
    }

    private void showCheckResult() {
        // A sharing review belongs in a visible Mygent, never behind the debug app.
        if (checkSession == null || checkOutcome == null || !visibleForRun()) return;
        deliverCheck(checkSession, checkOutcome);
        checkSession = checkOutcome = null;
    }

    private void startCheck(String id, String goal) {
        if (!visibleForRun() || !localRunPage() || capturing || checkSession != null ||
                picker != null || pendingExport != null || pendingFrame != null) {
            deliverCheck(id, "unavailable");
            return;
        }
        checkSession = id;
        TestActionService.check(this, goal, outcome -> {
            if (!id.equals(checkSession)) return;
            checkOutcome = outcome;
            showCheckResult();
        });
    }

    private void runPermissionResult(boolean granted) {
        granted &= getSystemService(android.app.NotificationManager.class).areNotificationsEnabled();
        runAlerts.enable(granted);
        if (localRunPage()) {
            web.evaluateJavascript("window.dispatchEvent(new CustomEvent('mygent:activity-permission',"
                    + "{detail:{granted:" + granted + "}}))", null);
        }
    }

    private void requestRunAlerts() {
        if (!visibleForRun() || !localRunPage() || pendingRunPermission) return;
        if (checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                == android.content.pm.PackageManager.PERMISSION_GRANTED) {
            runPermissionResult(true);
        } else {
            pendingRunPermission = true;
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, RUN_ALERTS);
        }
    }

    static void savePeerSetting(Context context, boolean enabled) {
        context.getSharedPreferences("live", MODE_PRIVATE).edit().putBoolean("background", enabled).apply();
    }

    private boolean peerEnabled() {
        return getSharedPreferences("live", MODE_PRIVATE).getBoolean("background", false);
    }

    void disablePeers() {
        savePeerSetting(this, false);
        reconcilePeers();
    }

    private void enablePeers() {
        if (checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATIONS);
        } else {
            savePeerSetting(this, true);
            reconcilePeers();
        }
    }

    private void reportLinks(int count) {
        if (isDestroyed() || PeerService.owner.get() != this) return;
        peers.report(count, SystemClock.elapsedRealtime());
        reconcilePeers();
    }

    private void setPeerStatus(String status) {
        if (peerStatus.equals(status)) return;
        peerStatus = status;
        if (!isDestroyed() && !isFinishing()) {
            web.evaluateJavascript("window.dispatchEvent(new Event('mygent:peer-status'))", null);
        }
    }

    boolean wantsPeerService() {
        return peers.requested() && peerEnabled() && peers.remaining(SystemClock.elapsedRealtime()) > 0
                && !isFinishing() && !isDestroyed() && PeerService.canNotify(this);
    }

    void peerServiceStarted() { setPeerStatus("active"); }

    void peerServiceFailed() {
        peers.failed();
        peerTimer.removeCallbacks(peerExpiry);
        setPeerStatus("paused");
    }

    void reconcilePeers() {
        if (PeerService.owner.get() != this) return;
        peerTimer.removeCallbacks(peerExpiry);
        boolean enabled = peerEnabled(), allowed = enabled && PeerService.canNotify(this);
        long now = SystemClock.elapsedRealtime();
        PeerSession.Action action = peers.reconcile(enabled, allowed, resumed && !isFinishing(), now);
        Intent service = new Intent(this, PeerService.class);
        if (action == PeerSession.Action.STOP) stopService(service);
        if (!peers.requested()) {
            setPeerStatus(!enabled ? "off" : !allowed ? "blocked" : peers.remaining(now) > 0 ? "paused" : "waiting");
            return;
        }
        // Handler never wakes a sleeping phone. Check elapsed time when it runs.
        peerTimer.postDelayed(peerExpiry, peers.remaining(now));
        if (action == PeerSession.Action.START) {
            setPeerStatus("starting");
            try {
                if (startForegroundService(service) == null) peerServiceFailed();
            } catch (RuntimeException denied) {
                peerServiceFailed();
            }
        }
    }

    private static String serviceState() {
        try {
            if (!Shizuku.pingBinder()) return "service unavailable";
            if (Shizuku.isPreV11()) return "version 11+ required";
            if (Shizuku.checkSelfPermission() != android.content.pm.PackageManager.PERMISSION_GRANTED)
                return "permission required";
            int uid = Shizuku.getUid();
            boolean batteryStats = Shizuku.checkRemotePermission(android.Manifest.permission.BATTERY_STATS)
                    == android.content.pm.PackageManager.PERMISSION_GRANTED;
            return (rikka.sui.Sui.isSui() ? "Sui · " : "") + "API " + Shizuku.getVersion() + " · UID " + uid
                    + (uid == 0 ? " (root)" : uid == 2000 ? " (shell)" : "")
                    + " · service BATTERY_STATS " + (batteryStats ? "available" : "restricted");
        } catch (RuntimeException error) {
            return "connection lost";
        }
    }

    private JSONObject probe() throws JSONException {
        ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
        getSystemService(ActivityManager.class).getMemoryInfo(memory);
        boolean hint = new java.io.File("/system/bin/su").exists()
                || new java.io.File("/system/xbin/su").exists();
        return new JSONObject().put("system", "Android " + Build.VERSION.RELEASE)
                .put("uid", android.os.Process.myUid()).put("ram", memory.totalMem)
                .put("peerStatus", peerStatus)
                .put("testActions", TestActionService.enabled())
                .put("testStatus", TestActionService.status())
                .put("optimized", !getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(getPackageName()))
                .put("free", getFilesDir().getUsableSpace())
                .put("battery", getSystemService(BatteryManager.class)
                        .getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY))
                .put("environment", hint ? "su detected · access unverified" : "Root unverified")
                .put("service", serviceState()).put("active", models.active()).put("status", models.status());
    }

    private void action(String op, String text) {
        if (!resumed || isFinishing() || isDestroyed() || capturing || web.getUrl() == null
                || !local(Uri.parse(web.getUrl()))) return;
        try {
            switch (op) {
                case "testSettings" -> new AlertDialog.Builder(this)
                        .setTitle("Optional debug app testing")
                        .setMessage("Android accessibility access can inspect other windows and perform actions. Mygent runs one reviewed action or up to six reviewed steps in a selected debug build. No view text or app list is sent to a model. Enable Mygent test actions manually if you agree. Disable it when finished.")
                        .setNegativeButton("Cancel", null)
                        .setPositiveButton("Open accessibility settings", (dialog, which) -> {
                            try { startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)); }
                            catch (RuntimeException ignored) { notice("Accessibility settings unavailable"); }
                        }).show();
                case "testAction" -> {
                    try {
                        JSONObject fields = new JSONObject(text);
                        if (fields.has("steps")) TestActionService.choosePlan(this, fields.getString("steps"));
                        else TestActionService.choose(this, fields.getString("viewId"),
                                fields.getString("operation"), fields.optString("sample", ""),
                                fields.optString("expectedViewId", ""));
                    } catch (JSONException ignored) { notice("Invalid test request"); }
                }
                case "stopTest" -> TestActionService.cancel();
                case "enablePeers" -> enablePeers();
                case "disablePeers" -> disablePeers();
                case "battery" -> {
                    try { startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); }
                    catch (ActivityNotFoundException unavailable) { action("settings", ""); }
                }
                case "settings" -> startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", getPackageName(), null)));
                case "downloads" -> startActivity(new Intent(android.app.DownloadManager.ACTION_VIEW_DOWNLOADS));
                case "share" -> startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND)
                        .setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), "Share"));
                case "capture" -> {
                    if (pendingFrame != null || FrameService.recipient.get() != null) return;
                    capturing = true;
                    startActivityForResult(getSystemService(MediaProjectionManager.class)
                            .createScreenCaptureIntent(), CAPTURE);
                }
                case "service" -> {
                    if (Shizuku.pingBinder() && !Shizuku.isPreV11()
                            && Shizuku.checkSelfPermission() != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                        new AlertDialog.Builder(this).setTitle("Shizuku")
                                .setMessage("Allow Mygent to request access to check the service UID, API version and BATTERY_STATS permission?")
                                .setNegativeButton("Cancel", null)
                                .setPositiveButton("Continue", (dialog, which) -> {
                                    try { Shizuku.requestPermission(1); }
                                    catch (RuntimeException error) { notice(serviceState()); }
                                }).show();
                    } else notice(serviceState());
                }
            }
        } catch (RuntimeException error) {
            capturing = false;
            notice("System action unavailable");
        }
    }

    private class Export {
        @JavascriptInterface public boolean documents(String payload) {
            return folders.post(payload);
        }

        @JavascriptInterface public String device(String payload) {
            try {
                if (payload == null || payload.length() > 20000) throw new JSONException("invalid");
                JSONObject request = new JSONObject(payload);
                String bridge = request.optString("op", "");
                String op = bridge.isEmpty() || bridge.equals("activity")
                        ? request.optString("action", bridge) : bridge;
                if ((bridge.isEmpty() || bridge.equals("activity")) && !op.startsWith("activity"))
                    throw new JSONException("invalid run signal");
                String text = request.optString("text", "");
                JSONObject result = new JSONObject();
                switch (op) {
                    case "activity", "activityPermission", "activityDisable" -> {
                        String id = request.optString("id", "");
                        String role = request.optString("role", "");
                        String title = request.optString("title", "");
                        String body = request.optString("body", "");
                        if (op.equals("activity") && (!id.matches("[a-zA-Z0-9:_-]{1,96}")
                                || !role.matches("active|observer|end")))
                            throw new JSONException("invalid activity");
                        boolean granted = getSystemService(android.app.NotificationManager.class)
                                .areNotificationsEnabled();
                        result.put("accepted", true).put("permission", granted ? "granted" : "not-granted");
                        runOnUiThread(() -> {
                            if (!localRunPage()) return;
                            if (op.equals("activityPermission")) requestRunAlerts();
                            else if (op.equals("activityDisable")) {
                                pendingRunPermission = false;
                                runAlerts.enable(false);
                            } else runAlerts.update(id, role, title, body);
                        });
                    }
                    case "probe" -> result = probe();
                    case "updateInfo" -> {
                        try {
                            result.put("current", getPackageManager().getPackageInfo(getPackageName(),
                                    android.content.pm.PackageManager.PackageInfoFlags.of(0)).versionName);
                        } catch (android.content.pm.PackageManager.NameNotFoundException invalid) {
                            throw new JSONException("version unavailable");
                        }
                    }
                    case "update" -> {
                        String tag = "v" + request.getString("version");
                        String digest = "sha256:" + request.getString("digest");
                        UpdatePolicy.metadata(tag, digest);
                        result.put("ok", true);
                        runOnUiThread(() -> {
                            if (localRunPage()) updates.check(tag, digest);
                        });
                    }
                    case "download" -> result.put("message", models.enqueue(request.getString("url"),
                            request.getString("sha256"), request.getLong("bytes")));
                    case "cancel" -> result.put("message", models.cancel());
                    case "links" -> {
                        if (!(request.get("connected") instanceof Integer count) || count < 0 || count > 8)
                            throw new JSONException("invalid count");
                        runOnUiThread(() -> reportLinks(count));
                    }
                    case "testAction" -> runOnUiThread(() -> action(op, payload));
                    case "checkAvailable" -> result.put("available", TestActionService.enabled());
                    case "checkAndroid", "cancelCheck" -> {
                        String id = request.getString("id");
                        if (!id.matches("[0-9a-f]{32}")) throw new JSONException("invalid check id");
                        String goal = request.optString("goal", "").replaceAll("[\\p{Cc}\\p{Cf}]+", " ").trim();
                        if (op.equals("checkAndroid") && (goal.isEmpty() || goal.length() > 500))
                            throw new JSONException("invalid check goal");
                        runOnUiThread(() -> {
                            if (op.equals("checkAndroid")) startCheck(id, goal);
                            else if (id.equals(checkSession)) clearCheck();
                        });
                    }
                    case "testSettings", "stopTest" -> runOnUiThread(() -> action(op, ""));
                    case "service", "capture", "share", "settings", "downloads", "enablePeers", "disablePeers", "battery" ->
                            runOnUiThread(() -> action(op, text));
                    default -> throw new JSONException("unsupported");
                }
                return result.toString();
            } catch (RuntimeException | JSONException invalid) {
                return "{\"error\":\"Action unavailable. Check the settings and current download.\"}";
            }
        }

        @JavascriptInterface public void saveText(String filename, String text) {
            byte[] bytes = text != null && text.length() <= MAX_EXPORT
                    ? text.getBytes(StandardCharsets.UTF_8) : null;
            if (bytes == null || bytes.length > MAX_EXPORT) {
                notice("Export exceeds 16 MiB");
                return;
            }
            runOnUiThread(() -> {
                if (isDestroyed() || isFinishing() || pendingExport != null || picker != null) return;
                String name = filename != null && filename.matches("[\\p{L}\\p{N}_][\\p{L}\\p{N}_ .-]{0,119}")
                        ? filename : "mygent.json";
                pendingExport = bytes;
                Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(name.endsWith(".json") ? "application/json" : "text/plain")
                        .putExtra(Intent.EXTRA_TITLE, name);
                try {
                    startActivityForResult(save, SAVE);
                } catch (ActivityNotFoundException e) {
                    pendingExport = null;
                    notice("System save dialog unavailable");
                }
            });
        }
    }

    boolean canChooseFolder() {
        return visibleForRun() && localRunPage() && picker == null && pendingExport == null && !capturing;
    }

    void sendFolderReply(String id, String data, boolean done) {
        if (localRunPage()) {
            web.evaluateJavascript("window.dispatchEvent(new CustomEvent('mygent:folder-response',"
                    + "{detail:{id:" + JSONObject.quote(id) + ",data:" + JSONObject.quote(data)
                    + ",done:" + done + "}}))", null);
        }
    }

    boolean granted(Uri uri, int mode) {
        return uri != null && "content".equals(uri.getScheme())
                && checkUriPermission(uri, android.os.Process.myPid(), android.os.Process.myUid(),
                mode) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        Intent choice = result == RESULT_OK ? data : null;
        if (code == FolderBridge.CHOOSE) {
            folders.selected(choice);
        } else if (code == CAPTURE) {
            if (choice == null) {
                capturing = false;
                return;
            }
            FrameService.recipient = new java.lang.ref.WeakReference<>(this);
            try {
                startForegroundService(new Intent(this, FrameService.class).putExtra("consent", choice));
            } catch (RuntimeException error) {
                FrameService.recipient.clear();
                showFrame(null);
            }
        } else if (code == FRAME && pendingFrame != null) {
            Bitmap frame = pendingFrame;
            pendingFrame = null;
            Uri uri = choice == null ? null : choice.getData();
            if (!granted(uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION)) return;
            new Thread(() -> {
                try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                    if (out == null || !frame.compress(Bitmap.CompressFormat.PNG, 100, out))
                        throw new IOException();
                    notice("Screenshot saved");
                } catch (IOException | RuntimeException error) {
                    notice("Could not save screenshot");
                }
            }, "MygentFrame").start();
        } else if (code == OPEN && picker != null) {
            ArrayList<Uri> files = new ArrayList<>();
            if (choice != null) {
                ClipData clip = choice.getClipData();
                if (clip != null) {
                    for (int i = 0; i < clip.getItemCount(); i++) files.add(clip.getItemAt(i).getUri());
                } else {
                    files.add(choice.getData());
                }
                files.removeIf(uri -> !granted(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION));
            }
            ValueCallback<Uri[]> callback = picker;
            picker = null;
            callback.onReceiveValue(files.isEmpty() ? null : files.toArray(new Uri[0]));
        } else if (code == SAVE && pendingExport != null) {
            byte[] bytes = pendingExport;
            pendingExport = null;
            if (choice == null) return;
            Uri uri = choice.getData();
            if (!granted(uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION)) {
                notice("Write permission denied");
                return;
            }
            new Thread(() -> {
                try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                    if (out == null) throw new IOException();
                    out.write(bytes);
                } catch (IOException | SecurityException e) {
                    notice("Could not write file");
                    return;
                }
                notice("File saved");
            }, "MygentExport").start();
        }
    }

    void showFrame(Bitmap frame) {
        capturing = false;
        if (frame == null) { notice("Screenshot unavailable"); return; }
        if (!resumed || isFinishing()) {
            pendingFrame = frame;
            web.postDelayed(() -> {
                if (!resumed && pendingFrame == frame) pendingFrame = null;
            }, 60000);
            notice("Return to Mygent to preview the screenshot");
            return;
        }
        ImageView preview = new ImageView(this);
        preview.setImageBitmap(frame);
        preview.setAdjustViewBounds(true);
        new AlertDialog.Builder(this).setTitle("Screenshot").setView(preview)
                .setNegativeButton("Close", null)
                .setNeutralButton("Open in Mygent", (dialog, which) -> openFrame(frame))
                .setPositiveButton("Save PNG", (dialog, which) -> {
                    pendingFrame = frame;
                    try {
                        startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                                .addCategory(Intent.CATEGORY_OPENABLE).setType("image/png")
                                .putExtra(Intent.EXTRA_TITLE, "mygent.png"), FRAME);
                    } catch (ActivityNotFoundException unavailable) {
                        pendingFrame = null;
                        notice("Saving unavailable");
                    }
                }).show();
    }

    // Only this explicit preview action can expose a frame to the bundled page.
    private void openFrame(Bitmap frame) {
        new Thread(() -> {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            if (!frame.compress(Bitmap.CompressFormat.JPEG, 85, output) || output.size() > 3_700_000) {
                notice("Could not prepare screenshot");
                return;
            }
            String url = "data:image/jpeg;base64," + Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP);
            runOnUiThread(() -> {
                if (!resumed || isFinishing() || isDestroyed() || web.getUrl() == null) return;
                Uri page = Uri.parse(web.getUrl());
                if (!local(page) || !"/index.html".equals(page.getPath())) return;
                web.evaluateJavascript("window.dispatchEvent(new CustomEvent('mygent:screen',"
                        + "{detail:{url:" + JSONObject.quote(url) + "}}))", null);
            });
        }, "MygentPreview").start();
    }

    @Override protected void onResume() {
        super.onResume();
        TestActionService.cancel();
        resumed = true;
        runAlerts.resume();
        checkAvailabilityChanged();
        showCheckResult();
        reconcilePeers();
        web.evaluateJavascript("window.dispatchEvent(new Event('mygent:peer-resume'))", null);
        if (pendingFrame != null) {
            Bitmap frame = pendingFrame;
            pendingFrame = null;
            showFrame(frame);
        }
    }

    @Override protected void onPause() {
        resumed = false;
        super.onPause();
    }

    private void notice(String text) {
        runOnUiThread(() -> Toast.makeText(getApplicationContext(), text, Toast.LENGTH_LONG).show());
    }

    @Override protected void onDestroy() {
        updates.close();
        clearCheck();
        folders.destroy();
        runAlerts.clear();
        if (PeerService.owner.get() == this) {
            TestActionService.cancel();
            PeerService.owner.clear();
            stopService(new Intent(this, PeerService.class));
        }
        peerTimer.removeCallbacks(peerExpiry);
        Shizuku.removeRequestPermissionResultListener(permission);
        pendingFrame = null;
        if (picker != null) picker.onReceiveValue(null);
        if (microphone != null) microphone.deny();
        microphone = null;
        pendingExport = null;
        web.removeJavascriptInterface("MygentAndroid");
        ((FrameLayout) web.getParent()).removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
