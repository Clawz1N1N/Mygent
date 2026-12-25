package local.mygent.app;

import android.app.*;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.view.WindowManager;

import java.lang.ref.WeakReference;

/** A single system-authorized projection, delivered only to the native preview. */
public final class FrameService extends Service {
    static WeakReference<MainActivity> recipient = new WeakReference<>(null);
    private final Handler main = new Handler(Looper.getMainLooper());
    private MediaProjection projection;
    private VirtualDisplay display;
    private ImageReader reader;
    private boolean ended;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (projection != null || ended) return START_NOT_STICKY;
        try {
            String channel = "capture";
            getSystemService(NotificationManager.class).createNotificationChannel(
                    new NotificationChannel(channel, "Screenshot", NotificationManager.IMPORTANCE_LOW));
            Notification note = new Notification.Builder(this, channel)
                    .setSmallIcon(android.R.drawable.ic_menu_camera)
                    .setContentTitle("Mygent · one screenshot").setOngoing(true).build();
            startForeground(2, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
            Object consent = android.os.Build.VERSION.SDK_INT >= 34
                    ? intent.getParcelableExtra("consent", Intent.class) : intent.getParcelableExtra("consent");
            if (!(consent instanceof Intent token)) throw new IllegalArgumentException("Missing projection consent");
            projection = getSystemService(MediaProjectionManager.class)
                    .getMediaProjection(Activity.RESULT_OK, token);
            projection.registerCallback(new MediaProjection.Callback() {
                @Override public void onStop() { finishFrame(null); }
            }, main);
            Rect bounds = getSystemService(WindowManager.class).getMaximumWindowMetrics().getBounds();
            float scale = Math.min(1f, 1600f / Math.max(bounds.width(), bounds.height()));
            int w = Math.round(bounds.width() * scale), h = Math.round(bounds.height() * scale);
            reader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2);
            reader.setOnImageAvailableListener(this::readFrame, main);
            display = projection.createVirtualDisplay("Mygent", w, h,
                    getResources().getDisplayMetrics().densityDpi,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader.getSurface(), null, main);
            main.postDelayed(() -> finishFrame(null), 10000);
        } catch (RuntimeException error) {
            finishFrame(null);
        }
        return START_NOT_STICKY;
    }

    private void readFrame(ImageReader source) {
        if (ended) return;
        Bitmap frame;
        try (Image image = source.acquireLatestImage()) {
            if (image == null) return;
            Image.Plane pixels = image.getPlanes()[0];
            if (pixels.getPixelStride() != 4) throw new IllegalStateException();
            int w = image.getWidth(), h = image.getHeight();
            // A final row need not contain trailing alignment bytes.
            java.nio.ByteBuffer data = pixels.getBuffer();
            java.nio.ByteBuffer packed = java.nio.ByteBuffer.allocate(w * h * 4);
            for (int y = 0; y < h; y++) {
                int row = y * pixels.getRowStride();
                data.limit(row + w * 4).position(row);
                packed.put(data);
            }
            frame = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            frame.copyPixelsFromBuffer(packed.flip());
        } catch (RuntimeException error) {
            frame = null;
        }
        finishFrame(frame);
    }

    private void finishFrame(Bitmap frame) {
        if (ended) return;
        ended = true;
        main.removeCallbacksAndMessages(null);
        if (display != null) display.release();
        if (reader != null) reader.close();
        if (projection != null) projection.stop();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
        MainActivity activity = recipient.get();
        recipient.clear();
        if (activity != null && !activity.isDestroyed()) activity.showFrame(frame);
    }

    @Override public void onDestroy() {
        finishFrame(null);
        super.onDestroy();
    }
}
