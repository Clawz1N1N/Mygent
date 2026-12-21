package local.mygent.app;

import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.provider.Settings;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.UUID;
import javax.net.ssl.HttpsURLConnection;

final class AppUpdate {
    private final MainActivity host;
    private AlertDialog dialog;
    private volatile int generation;
    private static final PackageManager.PackageInfoFlags FLAGS =
            PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES);

    AppUpdate(MainActivity host) { this.host = host; }

    void close() {
        generation++;
        if (dialog != null) dialog.dismiss();
        dialog = null;
    }

    private void show(int id, String message, String button, Runnable action) {
        host.runOnUiThread(() -> {
            if (id != generation) return;
            if (dialog != null) dialog.dismiss();
            dialog = null;
            if (!host.canChooseFolder()) return;
            AlertDialog.Builder builder = new AlertDialog.Builder(host).setTitle("Mygent update")
                    .setMessage(message).setNegativeButton(button == null ? "Close" : "Cancel", (d,w) -> close())
                    .setOnCancelListener(d -> close());
            if (action != null) builder.setPositiveButton(button, (d,w) -> {
                if (id != generation || !host.canChooseFolder()) return;
                try { action.run(); }
                catch (RuntimeException e) { show(id, "Android cannot open this action.", null, null); }
            });
            dialog = builder.show();
        });
    }

    private static HttpsURLConnection open(URI uri) throws IOException {
        HttpsURLConnection c = (HttpsURLConnection) uri.toURL().openConnection();
        c.setConnectTimeout(12000);
        c.setReadTimeout(20000);
        c.setUseCaches(false);
        c.setInstanceFollowRedirects(false);
        c.setRequestProperty("User-Agent", "Mygent-Android");
        c.setRequestProperty("Accept-Encoding", "identity");
        return c;
    }

    void check(String requested, String expectedDigest) {
        if (!host.canChooseFolder() || (dialog != null && dialog.isShowing())) return;
        int id = ++generation;
        show(id, "Verifying the selected GitHub release…", "", null);
        new Thread(() -> {
            try {
                File[] stale = host.getCacheDir().listFiles((dir,name) -> name.matches("update-[0-9a-f-]{36}\\.apk"));
                if (stale != null) for (File file : stale)
                    if (file.lastModified() < System.currentTimeMillis() - 86400000L) file.delete();
                HttpsURLConnection c = open(UpdatePolicy.metadata(requested, expectedDigest));
                JSONObject release;
                try {
                    if (c.getResponseCode() == 404) {
                        show(id, "No stable release is currently published.", null, null);
                        return;
                    }
                    if (c.getResponseCode() != 200) throw new IOException();
                    try (InputStream stream = c.getInputStream()) {
                        byte[] data = stream.readNBytes(1048577);
                        if (data.length > 1048576) throw new IOException();
                        release = new JSONObject(new String(data, StandardCharsets.UTF_8));
                    }
                } finally { c.disconnect(); }
                if (release.getBoolean("draft") || release.getBoolean("prerelease")) throw new IOException();
                String tag = release.getString("tag_name");
                if (!tag.equals(requested)) throw new IOException();
                PackageInfo installed = host.getPackageManager().getPackageInfo(host.getPackageName(), FLAGS);
                if (!UpdatePolicy.newer(tag, installed.versionName)) {
                    show(id, "Mygent " + installed.versionName + " is up to date.", null, null);
                    return;
                }
                JSONArray assets = release.getJSONArray("assets");
                for (int i = 0; i < assets.length(); i++) {
                    JSONObject asset = assets.getJSONObject(i);
                    if (!UpdatePolicy.ASSET.equals(asset.getString("name"))) continue;
                    String url = asset.getString("browser_download_url");
                    String digest = asset.getString("digest");
                    if (!expectedDigest.equals(digest) || !"uploaded".equals(asset.getString("state"))) throw new IOException();
                    long size = asset.getLong("size");
                    UpdatePolicy.validate(tag, url, digest, size);
                    show(id, installed.versionName + " → " + tag + "\nDownload " +
                            ((size + 1048575) / 1048576) + " MiB from GitHub and verify the package?",
                            "Download", () -> download(id, installed, tag, url, digest, size));
                    return;
                }
                show(id, "This release has no Android APK.", null, null);
            } catch (Exception e) {
                show(id, "Could not obtain a valid release from GitHub. Check connectivity and try later.", null, null);
            }
        }, "MygentUpdateCheck").start();
    }

    private void download(int id, PackageInfo before, String tag, String url, String digest, long size) {
        show(id, "Downloading and verifying " + tag + "…", "", null);
        new Thread(() -> {
            File apk = new File(host.getCacheDir(), "update-" + UUID.randomUUID() + ".apk");
            try {
                HttpsURLConnection c = open(URI.create(url));
                try {
                    int code = c.getResponseCode();
                    if (code == 301 || code == 302 || code == 307 || code == 308) {
                        URI redirect = URI.create(c.getHeaderField("Location"));
                        if (!UpdatePolicy.assetRedirect(redirect)) throw new IOException();
                        c.disconnect();
                        c = open(redirect);
                    }
                    if (c.getResponseCode() != 200 || generation != id) throw new IOException();
                    try (InputStream stream = c.getInputStream(); FileOutputStream out = new FileOutputStream(apk)) {
                        UpdatePolicy.copy(stream, out, size, digest, () -> generation != id);
                    }
                } finally { c.disconnect(); }
                PackageInfo after = host.getPackageManager().getPackageArchiveInfo(apk.getAbsolutePath(), FLAGS);
                if (after == null || !before.packageName.equals(after.packageName) ||
                        after.getLongVersionCode() <= before.getLongVersionCode() ||
                        !tag.equals("v" + after.versionName) || after.signingInfo == null ||
                        before.signingInfo == null || before.signingInfo.getApkContentsSigners().length == 0 ||
                        !Arrays.equals(before.signingInfo.getApkContentsSigners(), after.signingInfo.getApkContentsSigners())) {
                    apk.delete();
                    show(id, "The app ID, version or signing certificate differs. Use a build signed by the original publisher.", null, null);
                    return;
                }
                show(id, tag + " verified. Finish active work before updating. Android will ask you to approve installation.",
                        "Open installer", () -> install(id, apk));
            } catch (Exception failure) {
                apk.delete();
                show(id, "Download or verification failed. The installed app was kept.", null, null);
            }
        }, "MygentUpdateDownload").start();
    }

    @SuppressWarnings("deprecation")
    private void install(int id, File apk) {
        if (!host.getPackageManager().canRequestPackageInstalls()) {
            show(id, "Allow Mygent as an installation source in Android settings, then return here and tap Open installer.",
                    "Settings", () -> {
                        show(id, "Continue with the verified update?", "Open installer", () -> install(id, apk));
                        host.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + host.getPackageName())));
                    });
            return;
        }
        host.startActivity(new Intent(Intent.ACTION_INSTALL_PACKAGE)
                .setDataAndType(Uri.parse(UpdateProvider.BASE + apk.getName()), UpdateProvider.TYPE)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
    }
}
