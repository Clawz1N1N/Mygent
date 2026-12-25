package local.mygent.app;

import android.app.Notification;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.IBinder;

/** Keeps an already-running, user-visible WebView turn in the foreground.
 * Does not accept tasks, start work, or restart after process death. */
public final class RunService extends Service {
    // Service callbacks and card mutations run on the same main looper.
    private static RunService running;
    private int current;

    private void promote(int number, Notification note) {
        int type = android.os.Build.VERSION.SDK_INT >= 34
                ? ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE : ServiceInfo.FOREGROUND_SERVICE_TYPE_NONE;
        startForeground(number, note, type);
    }

    static boolean handoff(int from, int to, Notification note) {
        if (running == null || running.current != from) return false;
        running.promote(to, note);
        running.current = to;
        return true;
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        MainActivity owner = PeerService.owner.get();
        int number = intent == null ? 0 : intent.getIntExtra("card", 0);
        if (owner != null && number > 0) {
            try {
                Notification note = owner.runAlerts.foregroundNotification(number);
                if (note != null) {
                    promote(number, note);
                    current = number;
                    running = this;
                    return START_NOT_STICKY;
                }
            } catch (RuntimeException restricted) {
                // An OEM or system policy may block foreground promotion.
            }
            owner.runAlerts.foregroundEnded(number);
        }
        stopSelfResult(startId);
        return START_NOT_STICKY;
    }

    @Override public void onDestroy() {
        if (running == this) running = null;
        MainActivity owner = PeerService.owner.get();
        if (owner != null) owner.runAlerts.foregroundEnded(current);
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    public static final class Control extends BroadcastReceiver {
        @Override public void onReceive(Context context, Intent intent) {
            MainActivity owner = PeerService.owner.get();
            if (owner == null || intent == null || intent.getData() == null) return;
            try {
                int number = Integer.parseInt(intent.getData().getLastPathSegment());
                owner.runAlerts.control(number, intent.getAction());
            } catch (NumberFormatException invalid) {
                // Only an explicit immutable pending intent for a live card is accepted.
            }
        }
    }
}
