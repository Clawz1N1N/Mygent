package local.mygent.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.IBinder;
import java.lang.ref.WeakReference;

/** Shares the WebRTC host process. Never recreates a session after process death. */
public final class PeerService extends Service {
    private static final String CHANNEL = "live_peers", STOP = "local.mygent.app.STOP_PEERS";
    static WeakReference<MainActivity> owner = new WeakReference<>(null);

    static boolean canNotify(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (!manager.areNotificationsEnabled()) return false;
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        MainActivity activity = owner.get();
        if (intent != null && STOP.equals(intent.getAction())) {
            if (activity != null) activity.disablePeers();
            else MainActivity.savePeerSetting(this, false);
        } else if (intent != null && activity != null && activity.wantsPeerService()) {
            try {
                boolean uk = getResources().getConfiguration().getLocales().get(0).getLanguage().equals("uk");
                NotificationManager manager = getSystemService(NotificationManager.class);
                manager.createNotificationChannel(new NotificationChannel(CHANNEL,
                        uk ? "Підключені пристрої" : "Connected devices", NotificationManager.IMPORTANCE_LOW));
                PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class)
                        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP),
                        PendingIntent.FLAG_IMMUTABLE);
                PendingIntent stop = PendingIntent.getService(this, 0,
                        new Intent(this, PeerService.class).setAction(STOP), PendingIntent.FLAG_IMMUTABLE);
                Notification note = new Notification.Builder(this, CHANNEL)
                        .setSmallIcon(android.R.drawable.stat_notify_sync).setOngoing(true)
                        .setContentTitle(uk ? "Mygent · активне з’єднання" : "Mygent · live connection")
                        .setContentText(uk ? "Фоновий зв’язок увімкнено" : "Background connection enabled")
                        .setContentIntent(open).setOnlyAlertOnce(true)
                        .addAction(new Notification.Action.Builder(null, uk ? "Вимкнути" : "Turn off", stop).build())
                        .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE).build();
                startForeground(3, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
                activity.peerServiceStarted();
                return START_NOT_STICKY;
            } catch (RuntimeException denied) {
                activity.peerServiceFailed();
            }
        } else if (activity != null) activity.reconcilePeers();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf(startId);
        return START_NOT_STICKY;
    }
}
