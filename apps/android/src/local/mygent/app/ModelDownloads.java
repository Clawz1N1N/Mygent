package local.mygent.app;

import android.app.DownloadManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.widget.Toast;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import static android.app.DownloadManager.*;

/** Single transfer per process. DownloadManager keeps fetching if the activity goes away. */
final class ModelDownloads {
    private static ModelDownloads instance;

    static synchronized ModelDownloads get(Context context) {
        if (instance == null) instance = new ModelDownloads(context.getApplicationContext());
        return instance;
    }

    private final Context context;
    private final DownloadManager manager;
    private final SharedPreferences state;
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    private volatile String progress;
    private volatile boolean checking;

    private ModelDownloads(Context context) {
        this.context = context;
        manager = context.getSystemService(DownloadManager.class);
        state = context.getSharedPreferences("model", Context.MODE_PRIVATE);
        if (active()) {
            long job = id();
            worker.execute(() -> poll(job));
        }
    }

    private long id() { return state.getLong("id", -1); }
    boolean active() { return id() != -1; }
    String status() {
        String current = progress;
        return current != null ? current : state.getString("status", "");
    }

    synchronized String enqueue(String url, String hash, long bytes) {
        String name = ModelFile.validate(url, hash, bytes);
        if (active()) throw new IllegalStateException("Дочекайтеся поточного завантаження");
        if (manager == null) throw new IllegalStateException("DownloadManager недоступний");
        Request request = new Request(Uri.parse(url))
                .setTitle(name).setDescription("Mygent · Hugging Face")
                .setAllowedOverRoaming(false)
                .setNotificationVisibility(Request.VISIBILITY_VISIBLE)
                .setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS,
                        UUID.randomUUID() + ".part");
        long job = manager.enqueue(request);
        if (job < 0) throw new IllegalStateException("Не вдалося почати завантаження");
        progress = "Завантажується " + name;
        state.edit().clear().putLong("id", job).putString("name", name)
                .putLong("bytes", bytes).putString("hash", hash).apply();
        worker.execute(() -> poll(job));
        return "DownloadManager завантажує " + name + ". Після перевірки відкрийте Downloads/Mygent.";
    }

    synchronized String cancel() {
        if (!active()) return status();
        if (checking) return "Уже триває перевірка файлу";
        finish("Завантаження скасовано");
        return status();
    }

    private void poll(long job) {
        try {
            synchronized (this) {
                if (job != id()) return;
                try (Cursor rows = manager.query(new Query().setFilterById(id()))) {
                    if (rows == null || !rows.moveToFirst()) {
                        finish("Завантаження недоступне");
                        return;
                    }
                    int status = rows.getInt(rows.getColumnIndexOrThrow(COLUMN_STATUS));
                    if (status == STATUS_FAILED) {
                        finish("Помилка DownloadManager " + rows.getInt(rows.getColumnIndexOrThrow(COLUMN_REASON)));
                        return;
                    }
                    if (status != STATUS_SUCCESSFUL) {
                        long done = rows.getLong(rows.getColumnIndexOrThrow(COLUMN_BYTES_DOWNLOADED_SO_FAR));
                        progress = (status == STATUS_PAUSED ? "Пауза" : "Завантаження")
                                + " · " + done / 1048576 + " МіБ · " + state.getString("name", "");
                        worker.schedule(() -> poll(job), 3, TimeUnit.SECONDS);
                        return;
                    }
                    checking = true;
                    progress = "Перевірка GGUF та копіювання…";
                }
            }
            publish();
            finish("Збережено в Downloads/Mygent · " + state.getString("name", ""));
        } catch (IOException | RuntimeException error) {
            synchronized (this) {
                if (job == id()) finish("Перевірте вільне місце, розмір GGUF та SHA-256. Файл не збережено.");
            }
        }
    }

    private void publish() throws IOException {
        ContentResolver resolver = context.getContentResolver();
        String previous = state.getString("pending", null);
        if (previous != null) resolver.delete(Uri.parse(previous), "is_pending=1", null);
        ContentValues values = new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME, state.getString("name", "model.gguf"));
        values.put(MediaStore.Downloads.MIME_TYPE, "application/octet-stream");
        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Mygent");
        values.put(MediaStore.Downloads.IS_PENDING, 1);
        Uri target = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (target == null) throw new IOException();
        state.edit().putString("pending", target.toString()).apply();
        try {
            try (InputStream input = new android.os.ParcelFileDescriptor.AutoCloseInputStream(
                    manager.openDownloadedFile(id()));
                 OutputStream output = resolver.openOutputStream(target, "w")) {
                if (output == null) throw new IOException();
                ModelFile.copy(input, output, state.getString("hash", ""), state.getLong("bytes", 0));
            }
            values.clear();
            values.put(MediaStore.Downloads.IS_PENDING, 0);
            if (resolver.update(target, values, null, null) != 1) throw new IOException();
        } catch (IOException | RuntimeException error) {
            resolver.delete(target, null, null);
            throw error;
        }
    }

    private synchronized void finish(String message) {
        try { manager.remove(id()); } catch (RuntimeException ignored) {}
        progress = null;
        checking = false;
        state.edit().clear().putString("status", message).apply();
        new Handler(Looper.getMainLooper()).post(() ->
                Toast.makeText(context, message, Toast.LENGTH_LONG).show());
    }
}
