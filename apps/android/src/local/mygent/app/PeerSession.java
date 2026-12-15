package local.mygent.app;

/** Main-thread policy. A live WebView must renew the lease, even while the device panel is closed. */
final class PeerSession {
    static final long LEASE_MS = 5 * 60_000;
    private long expires;
    private int peers;
    private boolean requested;
    enum Action { START, KEEP, STOP, IDLE }

    void report(int connected, long now) {
        peers = connected;
        expires = now + LEASE_MS;
    }

    long remaining(long now) { return peers > 0 ? Math.max(0, expires - now) : 0; }

    Action reconcile(boolean enabled, boolean notifications, boolean visible, long now) {
        if (!enabled || !notifications || remaining(now) == 0) {
            if (!requested) return Action.IDLE;
            requested = false;
            return Action.STOP;
        }
        if (requested) return Action.KEEP;
        if (!visible) return Action.IDLE;
        requested = true;
        return Action.START;
    }

    boolean requested() { return requested; }
    void failed() { requested = false; }
}
