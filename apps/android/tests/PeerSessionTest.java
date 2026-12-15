package local.mygent.app;

import static local.mygent.app.PeerSession.Action.*;

public final class PeerSessionTest {
    private static void expect(PeerSession.Action expected, PeerSession.Action actual) {
        if (actual != expected) throw new AssertionError(expected + " != " + actual);
    }

    public static void main(String[] args) {
        PeerSession session = new PeerSession();
        expect(IDLE, session.reconcile(true, true, true, 0));
        session.report(1, 0);
        expect(IDLE, session.reconcile(false, true, true, 0));
        expect(IDLE, session.reconcile(true, false, true, 0));
        expect(IDLE, session.reconcile(true, true, false, 0));
        expect(START, session.reconcile(true, true, true, 0));
        expect(KEEP, session.reconcile(true, true, false, 10));
        session.report(2, 90_000);
        expect(KEEP, session.reconcile(true, true, false, 300_000));
        expect(STOP, session.reconcile(true, true, false, 390_000));
        expect(IDLE, session.reconcile(true, true, true, 400_000));
        session.report(1, 410_000);
        expect(START, session.reconcile(true, true, true, 410_000));
        session.failed();
        expect(IDLE, session.reconcile(true, true, false, 411_000));
        expect(START, session.reconcile(true, true, true, 420_000));
        expect(STOP, session.reconcile(true, false, false, 420_001));
        expect(START, session.reconcile(true, true, true, 420_002));
        expect(STOP, session.reconcile(false, true, true, 420_003));
        expect(START, session.reconcile(true, true, true, 420_004));
        session.report(0, 420_005);
        expect(STOP, session.reconcile(true, true, false, 420_005));
        expect(IDLE, session.reconcile(true, true, true, 420_006));
    }
}
