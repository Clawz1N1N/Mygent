package local.mygent.app;

import java.util.ArrayList;
import java.util.List;
import java.util.HashSet;

/** A bounded, single-use sequence. Only observations can be retried. */
final class FreefallPlan {
    // Under the Android bridge's 20,000-char JSON budget even with escaped newlines.
    static final int SCRIPT_LIMIT = 16 * 1024;

    // Accessibility events already reflect a change. Wake a pending observation
    // early, at most once per 120 Hz frame, without postponing earlier reads.
    static int wakeDelay(long now, long scheduled, long previous) {
        long due = Math.max(now, previous + 8);
        return due < scheduled ? (int) (due - now) : -1;
    }

    static final String SAMPLE = "Mygent test";
    private static final List<String> mutations = List.of("showOnScreen", "expand", "collapse", "setProgress", "check", "uncheck", "focus", "blur", "select", "deselect", "fillSample", "tap", "forward", "backward", "longPress",
            "scrollUp", "scrollDown", "scrollLeft", "scrollRight", "scrollTo");
    static final List<String> assertions = List.of("enabled", "disabled", "checked", "unchecked", "selected");
    enum Toggle { SATISFIED, CLICK, UNSUPPORTED }
    enum Transition { SATISFIED, PERFORM, UNSUPPORTED }
    enum Expansion {
        FULL, COLLAPSED, PARTIAL, UNKNOWN;

        // Before API 36 only a single, unambiguous inverse action indicates state.
        static Expansion infer(boolean canExpand, boolean canCollapse) {
            if (canExpand == canCollapse) return UNKNOWN;
            return canExpand ? COLLAPSED : FULL;
        }

        Transition request(boolean expand, boolean available) {
            if (this == (expand ? FULL : COLLAPSED)) return Transition.SATISFIED;
            return available ? Transition.PERFORM : Transition.UNSUPPORTED;
        }
    }
    record Step(String operation, String id, Integer value, Integer column) {
        Step(String operation, String id) { this(operation, id, null, null); }
        boolean inside(int rows, int columns) {
            return operation.equals("scrollTo") && value >= 0 && column >= 0 && value < rows && column < columns;
        }
        boolean accepts(float min, float max, float current) {
            return value != null && Float.isFinite(min) && Float.isFinite(max) &&
                    min < max && current >= min && current <= max && value >= min && value <= max;
        }
        Toggle toggle(boolean checkable, boolean checked, boolean canClick) {
            if (!checkable || !(operation.equals("check") || operation.equals("uncheck")))
                return Toggle.UNSUPPORTED;
            if (checked == operation.equals("check")) return Toggle.SATISFIED;
            return canClick ? Toggle.CLICK : Toggle.UNSUPPORTED;
        }
        // Android often exposes only the inverse action once a control has
        // reached the requested state. A plain label is not a cleared control.
        Transition transition(boolean current, boolean canRequest, boolean canSet) {
            boolean desired = switch (operation) {
                case "focus", "select" -> true;
                case "blur", "deselect" -> false;
                default -> throw new IllegalArgumentException();
            };
            if (current != desired) return canRequest ? Transition.PERFORM : Transition.UNSUPPORTED;
            return current || canSet || canRequest ? Transition.SATISFIED : Transition.UNSUPPORTED;
        }
        boolean settles() { return operation.equals("ready") || operation.equals("stable"); }
        boolean observes() { return settles() || List.of("expanded", "collapsed", "progress", "unfocused", "unselected", "focused", "editable", "empty", "matchesSample").contains(operation) || assertions.contains(operation) || operation.equals("visible") || operation.equals("gone"); }
        String requiredCheck() {
            return switch (operation) {
                case "showOnScreen" -> "stable";
                case "expand" -> "expanded";
                case "collapse" -> "collapsed";
                case "setProgress" -> "progress";
                case "check" -> "checked";
                case "uncheck" -> "unchecked";
                case "focus" -> "focused";
                case "blur" -> "unfocused";
                case "select" -> "selected";
                case "deselect" -> "unselected";
                case "fillSample" -> "matchesSample";
                default -> null;
            };
        }
        String label() { return operation + " " + id + (value == null ? "" : " " + value) + (column == null ? "" : " " + column); }
    }

    private final List<Step> steps = new ArrayList<>();
    private final StringBuilder times = new StringBuilder();
    private int index, interval;
    private long start, stableSince = -1;
    private int stableWindow = -1;
    private String stableBounds;
    private boolean stopped;
    // Stable numeric codes for the Rune JNI boundary. No app IDs leave the activity.
    static final int CANCELLED = 1, EXPIRED = 2, INTERRUPTED = 3;
    // Timings and failure codes only. No screen text or app identifiers.
    static final int ASSERT_TIMEOUT = 1, ACTION_FAILED = 2, NOT_FOUND = 3,
            UNAVAILABLE = 4, DISABLED = 5, FIELD_CHANGED = 6, WINDOW_CHANGED = 7, UNSUPPORTED = 8, TARGET_CHANGED = 9,
            REPLACED = 10;
    private int failure, slowest;
    private long peak;
    int failure() { return failure; }
    int slowest() { return slowest; }
    long peak() { return peak; }
    String diagnostics() {
        String reason = switch (failure) {
            case ASSERT_TIMEOUT -> "Expected state timed out.";
            case ACTION_FAILED -> "Action not confirmed. Inspect before retrying.";
            case NOT_FOUND -> "Control not found.";
            case UNAVAILABLE -> "Control hidden or stale.";
            case DISABLED -> "Control disabled.";
            case FIELD_CHANGED -> "Field no longer empty or editable.";
            case WINDOW_CHANGED -> "Target window unavailable.";
            case TARGET_CHANGED -> "Control moved or changed after settling. No action sent for this step.";
            case REPLACED -> "Control replaced during a state change. Inspect before retrying.";
            case UNSUPPORTED -> "Control does not support this action in its current state.";
            default -> "";
        };
        return (reason.isEmpty() ? "" : "\n" + reason) +
                (slowest == 0 ? "" : "\nLongest measured step: " + slowest + " (" + peak + " ms)");
    }
    private int interruption;
    int interruption() { return interruption; }
    void interrupt(int reason, long now) {
        // A dismissed preflight isn't a test. A late timeout cannot replace a verdict.
        if (interval == 0 || stopped) return;
        if (reason < CANCELLED || reason > INTERRUPTED) throw new IllegalArgumentException();
        duration = Math.max(0L, now - began);
        stopped = true;
        interruption = reason;
    }
    private long began, duration;
    boolean complete() { return stopped; }
    int total() { return steps.size(); }
    int passed() { return index; }
    long elapsed() { return duration; }

    FreefallPlan(String script) {
        if (script == null || script.length() > SCRIPT_LIMIT) throw new IllegalArgumentException();
        String[] lines = script.trim().split("\\r?\\n");
        if (lines.length < 2) throw new IllegalArgumentException();
        HashSet<String> observed = new HashSet<>();
        for (String line : lines) {
            String[] fields = line.trim().split("[ \\t]+");
            boolean range = fields[0].equals("setProgress") || fields[0].equals("progress");
            boolean position = fields[0].equals("scrollTo");
            if (fields.length != (position ? 4 : range ? 3 : 2) || !fields[1].matches("[a-zA-Z_][a-zA-Z0-9_]{0,79}"))
                throw new IllegalArgumentException();
            Integer value = null;
            if (range) {
                if (!fields[2].matches("0|-?[1-9][0-9]{0,7}")) throw new IllegalArgumentException();
                value = Integer.valueOf(fields[2]);
                // Android's SET_PROGRESS uses a float, so reject lossy integer inputs.
                if (Math.abs(value) > (1 << 24)) throw new IllegalArgumentException();
            }
            Integer column = null;
            if (position) {
                for (int i = 2; i <= 3; ++i)
                    if (!fields[i].matches("0|[1-9][0-9]{0,9}")) throw new IllegalArgumentException();
                value = Integer.valueOf(fields[2]);
                column = Integer.valueOf(fields[3]);
            }
            Step step = new Step(fields[0], fields[1], value, column);
            // A typo or inaccessible control must never look like a successful dismissal.
            if (step.operation().equals("gone") && !observed.contains(step.id()))
                throw new IllegalArgumentException();
            if (!step.observes() && (!mutations.contains(step.operation()) ||
                    (!steps.isEmpty() && !steps.get(steps.size() - 1).observes())))
                throw new IllegalArgumentException();
            Step previous = steps.isEmpty() ? null : steps.get(steps.size()-1);
            if (previous != null && previous.operation().equals("scrollTo") &&
                    (previous.id().equals(step.id()) || !(step.settles() || step.operation().equals("visible"))))
                throw new IllegalArgumentException();
            if (step.operation().equals("fillSample") && !new Step("empty",step.id()).equals(previous))
                throw new IllegalArgumentException();
            String check = previous == null ? null : previous.requiredCheck();
            if (check != null && (!check.equals(step.operation()) || !previous.id().equals(step.id()) ||
                    !java.util.Objects.equals(previous.value(), step.value())))
                throw new IllegalArgumentException();
            if (step.operation().equals("matchesSample") && check == null)
                throw new IllegalArgumentException();
            observed.add(step.id());
            steps.add(step);
        }
        if (!steps.get(steps.size() - 1).observes()) throw new IllegalArgumentException();
    }

    String review() {
        StringBuilder out = new StringBuilder();
        for (Step step : steps) {
            out.append("\n").append(step.label());
            if (step.operation().equals("fillSample")) out.append(" = ").append(SAMPLE);
        }
        return out.toString();
    }

    String progress() { return (index + 1) + "/" + steps.size() + " · " + step().label(); }
    String times() { return times.toString(); }
    Step step() {
        if (stopped) throw new IllegalStateException();
        return steps.get(index);
    }

    // Keep the same Android source across a state write and its required read,
    // including the empty-field check before writing. A view ID may be reused.
    private int sourceWindow = -1, sourceRevision;
    boolean matchesSource(int window, int revision) {
        if (index > 0 && (steps.get(index - 1).requiredCheck() != null || step().operation().equals("fillSample")))
            return sourceWindow == window && sourceRevision == revision;
        sourceWindow = window;
        sourceRevision = revision;
        return true;
    }

    boolean requiresRecheck() {
        if (index == 0 || step().observes()) return false;
        Step prior = steps.get(index - 1);
        return prior.settles() && prior.id().equals(step().id());
    }

    boolean unchanged(int window, String bounds, boolean clickable) {
        return requiresRecheck() && window == stableWindow && bounds != null && bounds.equals(stableBounds)
                && (clickable || !steps.get(index - 1).operation().equals("ready"));
    }

    void begin(long now) {
        if (interval != 0 || stopped) throw new IllegalStateException();
        began = start = now;
        interval = 16;
    }

    // Positive delay for a read or next step, zero on completion, -1 on failure.
    int observe(boolean success, long now, int window) {
        return observe(success, now, window, null);
    }

    int observe(boolean success, long now, int window, String bounds) {
        return observe(success, now, window, bounds, 0);
    }

    int observe(boolean success, long now, int window, String bounds, int cause) {
        if (interval == 0 || stopped || now < start) throw new IllegalStateException();
        long elapsed = now - start;
        boolean ready = step().settles();
        int timeout = ready ? 10000 : 2500;
        if (ready || step().operation().equals("gone")) {
            // A transition can temporarily remove a whole subtree. Require a
            // second observation after a quiet interval in the same window.
            if (!success || window < 0 || (ready && bounds == null)) stableSince = -1;
            else if (stableSince < 0 || window != stableWindow ||
                    (ready && !bounds.equals(stableBounds))) stableSince = now;
            stableBounds = bounds;
            stableWindow = window;
            success = stableSince >= 0 && now - stableSince >= 96;
        }
        if (step().observes() && elapsed > timeout) success = false;
        if (!success && cause != REPLACED && step().observes() && elapsed < timeout) {
            int delay = Math.min(interval, (int)(timeout - elapsed));
            if (stableSince >= 0) delay = Math.min(delay, (int)(96 - (now - stableSince)));
            interval = Math.min(interval * 2, 128);
            return delay;
        }
        if (index != 0) times.append(" / ");
        times.append(elapsed);
        if (slowest == 0 || elapsed > peak) {
            slowest = index + 1;
            peak = elapsed;
        }
        if (!success) failure = cause != 0 ? cause : step().observes() ? ASSERT_TIMEOUT : ACTION_FAILED;
        if (success) index++;
        stopped = !success || index == steps.size();
        if (stopped) { duration = now - began; return success ? 0 : -1; }
        start = now;
        stableSince = -1;
        interval = 16;
        return interval;
    }
}
