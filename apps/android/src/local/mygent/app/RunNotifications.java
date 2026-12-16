package local.mygent.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/** Main-thread run leases. Text and run IDs never enter shared preferences or intents. */
final class RunNotifications {
    private static final String WORK = "mygent_work", WATCH = "mygent_watch";
    private static final long LEASE = 10 * 60_000, INTERVAL = 850;
    private static final AtomicInteger serial = new AtomicInteger(100);
    private final MainActivity activity;
    private final NotificationManager manager;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final LinkedHashMap<String, Card> cards = new LinkedHashMap<>();
    private final boolean uk;
    private boolean enabled;
    private int foreground;

    RunNotifications(MainActivity owner) {
        activity = owner;
        manager = owner.getSystemService(NotificationManager.class);
        uk = owner.getResources().getConfiguration().getLocales().get(0).getLanguage().equals("uk");
        enabled = owner.getSharedPreferences("live", Context.MODE_PRIVATE).getBoolean("runAlerts", false);
        // Process death can leave a normal notification even after the WebView has gone away.
        for (var n : manager.getActiveNotifications()) {
            String channel = n.getNotification().getChannelId();
            if (WORK.equals(channel) || WATCH.equals(channel)) manager.cancel(n.getId());
        }
    }

    void enable(boolean requested) {
        enabled = requested && manager.areNotificationsEnabled();
        activity.getSharedPreferences("live", Context.MODE_PRIVATE).edit()
                .putBoolean("runAlerts", enabled).apply();
        if (!enabled) clear();
    }

    private boolean permitted(boolean local) {
        if (!enabled || !manager.areNotificationsEnabled()) return false;
        String id = local ? WORK : WATCH;
        NotificationChannel channel = manager.getNotificationChannel(id);
        if (channel == null) {
            String title = local ? (uk ? "Активні завдання" : "Active tasks")
                    : (uk ? "Інші пристрої" : "Other devices");
            channel = new NotificationChannel(id, title, NotificationManager.IMPORTANCE_LOW);
            channel.setShowBadge(false);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            manager.createNotificationChannel(channel);
        }
        return channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    private final class Card {
        final String id;
        final int number = serial.incrementAndGet();
        final boolean local;
        final long when = System.currentTimeMillis();
        final Runnable draw = () -> show(this);
        final Runnable expire;
        boolean silent, queued, stopRequested;
        long lastShown;
        String title = "", body = "";
        Card(String id, boolean local) {
            this.id = id;
            this.local = local;
            expire = () -> { if (cards.get(id) == this) remove(this); };
        }
    }

    void update(String id, String role, String title, String body) {
        Card current = cards.get(id);
        boolean local = "active".equals(role);
        if (current != null && (current.local != local || role.equals("end"))) {
            remove(current);
            current = null;
        }
        if (role.equals("end")) return;
        if (!permitted(local)) {
            if (current != null) remove(current);
            return;
        }
        if (current == null) {
            if (cards.size() >= 24) return;
            current = new Card(id, local);
            cards.put(id, current);
        }
        ui.removeCallbacks(current.expire);
        ui.postDelayed(current.expire, LEASE);
        if (current.silent || current.stopRequested) return;
        String heading = clean(title, 100), text = clean(body, 360);
        if (current.lastShown != 0 && heading.equals(current.title) && text.equals(current.body)) return;
        current.title = heading;
        current.body = text;
        if (current.queued) return;
        long wait = current.lastShown + INTERVAL - SystemClock.uptimeMillis();
        if (current.lastShown == 0 || wait <= 0) show(current);
        else {
            current.queued = true;
            ui.postDelayed(current.draw, wait);
        }
    }

    private static String clean(String text, int limit) {
        String flat = text.replaceAll("[\\p{Cc}\\p{Cf}]+", " ").trim();
        if (flat.codePointCount(0, flat.length()) <= limit) return flat;
        return flat.substring(0, flat.offsetByCodePoints(0, limit)) + "…";
    }

    private PendingIntent control(Card card, String verb) {
        Intent intent = new Intent(activity, RunService.Control.class).setAction(verb)
                .setData(Uri.parse("mygent-run://local/" + card.number));
        return PendingIntent.getBroadcast(activity, card.number, intent, PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification build(Card card) {
        PendingIntent open = PendingIntent.getActivity(activity, 0, new Intent(activity, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE);
        String channel = card.local ? WORK : WATCH;
        String fallback = card.local ? (uk ? "Виконання на цьому пристрої" : "Working on this device")
                : (uk ? "Виконання на іншому пристрої" : "Working on another device");
        int icon = android.R.drawable.stat_notify_sync;
        Notification publicVersion = new Notification.Builder(activity, channel)
                .setSmallIcon(icon).setContentTitle("Mygent").setContentText(fallback)
                .setLocalOnly(true).build();
        Notification.Builder builder = new Notification.Builder(activity, channel)
                .setSmallIcon(icon).setWhen(card.when).setContentIntent(open)
                .setDeleteIntent(control(card, "dismiss"))
                .setPublicVersion(publicVersion).setVisibility(Notification.VISIBILITY_PRIVATE)
                .setOnlyAlertOnce(true).setLocalOnly(true)
                .setContentTitle(card.title.isEmpty() ? fallback : card.title)
                .setContentText(card.body).setStyle(new Notification.BigTextStyle().bigText(card.body));
        if (card.local) {
            builder.setOngoing(true).setCategory(Notification.CATEGORY_PROGRESS)
                    .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
                    .addAction(new Notification.Action.Builder(null, uk ? "Зупинити" : "Stop",
                            control(card, "stop")).build());
        }
        return builder.build();
    }

    private void show(Card card) {
        card.queued = false;
        if (card.silent || cards.get(card.id) != card) return;
        try {
            if (!permitted(card.local)) { remove(card); return; }
            boolean first = card.lastShown == 0;
            card.lastShown = SystemClock.uptimeMillis();
            manager.notify(card.number, build(card));
            // Only a fresh user-approved local action can promote the host process.
            if (!first || !card.local || foreground != 0 || !activity.visibleForRun()) return;
            foreground = card.number;
            Intent start = new Intent(activity, RunService.class).putExtra("card", card.number);
            try {
                if (activity.startForegroundService(start) == null) foreground = 0;
            } catch (RuntimeException restricted) {
                foreground = 0; // The normal local notification still has a Stop action.
            }
        } catch (RuntimeException denied) {
            remove(card);
        }
    }

    Notification foregroundNotification(int number) {
        if (foreground == 0 || number != foreground || !permitted(true)) return null;
        for (Card card : cards.values())
            if (card.number == number && !card.silent) return build(card);
        return null;
    }

    void foregroundEnded(int number) {
        if (foreground == number) foreground = 0;
    }

    // The OS can defer JavaScript while a different app is in front. Replay
    // only live unacknowledged Stop requests, never an unrelated run.
    void resume() {
        for (Card card : new ArrayList<>(cards.values())) {
            if (card.stopRequested && cards.get(card.id) == card) activity.stopRun(card.id);
        }
    }

    void control(int number, String verb) {
        for (Card card : cards.values()) {
            if (card.number != number) continue;
            if ("dismiss".equals(verb)) {
                // Android 14+ may let users dismiss ongoing notifications too.
                card.silent = true;
                ui.removeCallbacks(card.draw);
            } else if ("stop".equals(verb) && card.local) {
                card.stopRequested = true;
                card.body = uk ? "Запит на зупинку надіслано" : "Stop requested";
                ui.removeCallbacks(card.draw);
                // A Stop pressed while a WebView is suspended should not
                // leave a stale reply preview visible during cancellation.
                if (!card.silent) show(card);
                activity.stopRun(card.id);
            }
            return;
        }
    }

    private void remove(Card card) {
        cards.remove(card.id);
        ui.removeCallbacks(card.draw);
        ui.removeCallbacks(card.expire);
        if (foreground == card.number) {
            foreground = 0;
            // Keep other approved, in-progress turns alive when this turn
            // completes. Do not launch or revive a service in the background.
            for (Card next : cards.values()) {
                if (!next.local || next.silent || next.stopRequested || next.lastShown == 0) continue;
                try {
                    if (permitted(true) && RunService.handoff(card.number, next.number, build(next))) {
                        foreground = next.number;
                        break;
                    }
                } catch (RuntimeException restricted) { break; }
            }
            if (foreground == 0) activity.stopService(new Intent(activity, RunService.class));
        }
        manager.cancel(card.number);
    }

    void clear() {
        if (foreground != 0) {
            foreground = 0;
            activity.stopService(new Intent(activity, RunService.class));
        }
        for (Card card : new ArrayList<>(cards.values())) remove(card);
    }
}
