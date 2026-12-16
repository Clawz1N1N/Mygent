package local.mygent.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** Keep DocumentsProvider operations off the UI and JavaScript bridge threads. */
final class FolderBridge {
    static final int CHOOSE = 74;
    private static final String FAIL = "{\"error\":\"Folder unavailable. Check permissions, UTF-8 and the 1 MiB file limit.\"}";
    private final ThreadPoolExecutor worker = new ThreadPoolExecutor(1, 1, 30, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(4), fn -> new Thread(fn, "MygentFolder"));
    private final MainActivity owner;
    private final DocumentFolders folders;
    private volatile int page;
    private boolean selecting;
    private String requestId;
    private boolean readOnly;

    FolderBridge(MainActivity owner) {
        this.owner = owner;
        folders = new DocumentFolders(owner.getContentResolver());
        worker.allowCoreThreadTimeOut(true);
    }

    void reset() {
        page++;
        requestId = null;
        folders.clear();
        worker.getQueue().clear();
    }

    void destroy() { reset(); worker.shutdownNow(); }

    boolean post(String payload) {
        if (payload == null || payload.length() > 13 * 1024 * 1024) return false;
        int epoch = page;
        try {
            JSONObject request = new JSONObject(payload);
            String id = request.getString("id");
            if (!id.matches("[0-9a-f]{32}")) return false;
            if (request.getString("action").equals("select")) {
                boolean locked = request.getBoolean("readOnly");
                owner.runOnUiThread(() -> choose(epoch, id, locked));
            } else {
                worker.execute(() -> {
                    if (epoch != page) return;
                    try {
                        reply(epoch, id, folders.operation(request).toString());
                    } catch (IOException | JSONException | RuntimeException invalid) {
                        reply(epoch, id, FAIL);
                    }
                });
            }
            return true;
        } catch (JSONException | RuntimeException invalid) {
            return false;
        }
    }

    private void choose(int epoch, String id, boolean locked) {
        if (epoch != page) return;
        if (selecting || !owner.canChooseFolder()) { reply(epoch, id, FAIL); return; }
        readOnly = locked;
        requestId = id;
        selecting = true;
        try {
            Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (!locked) pick.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            owner.startActivityForResult(pick, CHOOSE);
        } catch (RuntimeException error) {
            selecting = false;
            requestId = null;
            reply(epoch, id, FAIL);
        }
    }

    void selected(Intent choice) {
        selecting = false;
        String id = requestId;
        if (id == null) return;
        requestId = null;
        int epoch = page;
        boolean locked = readOnly;
        Uri tree = choice == null ? null : choice.getData();
        if (tree == null) { reply(epoch, id, "{\"cancelled\":true}"); return; }
        int mode = Intent.FLAG_GRANT_READ_URI_PERMISSION | (locked ? 0 : Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        if ((choice.getFlags() & mode) != mode || !owner.granted(tree, mode)) {
            reply(epoch, id, FAIL);
            return;
        }
        try {
            worker.execute(() -> {
                if (epoch != page) return;
                try {
                    JSONObject answer = folders.select(tree, locked);
                    if (epoch != page) { folders.clear(); return; }
                    reply(epoch, id, answer.toString());
                } catch (IOException | JSONException | RuntimeException error) {
                    reply(epoch, id, FAIL);
                }
            });
        } catch (RuntimeException unavailable) {
            reply(epoch, id, FAIL);
        }
    }

    private void reply(int epoch, String id, String result) {
        String encoded = Base64.encodeToString(result.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
        owner.runOnUiThread(() -> {
            if (epoch != page) return;
            // Only an opaque hex request ID and Base64 cross evaluateJavascript.
            for (int offset = 0; offset < encoded.length(); offset += 48000) {
                int end = Math.min(offset + 48000, encoded.length());
                owner.sendFolderReply(id, encoded.substring(offset, end), end == encoded.length());
            }
        });
    }
}
