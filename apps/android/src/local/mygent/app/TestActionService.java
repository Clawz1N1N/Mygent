package local.mygent.app;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.KeyguardManager;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.InputType;
import android.view.Gravity;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.List;
import java.util.TreeSet;
import java.util.function.Consumer;

/**
 * One reviewed test against named resources in a locally selected debug build.
 * Only Android can bind this service. No node text, screenshots or package
 * inventory ever cross the WebView bridge. Nothing is queued across restarts.
 */
public final class TestActionService extends AccessibilityService {
    private static volatile TestActionService current;
    private static volatile String result = "No test action requested.";
    private final Handler main = new Handler(Looper.getMainLooper());
    private String target, resource, operation, sample, expected;
    private static final List<String> assertions = FreefallPlan.assertions;
    private FreefallPlan plan;
    private Runnable pendingRead;
    private long readAt, lastReadAt;
    private int targetUid;
    private long expires;
    private LinearLayout banner;
    private AlertDialog checkDialog;
    private Consumer<String> onCheck;

    static String status() { return current == null ? "Test actions service is off." : result; }
    static boolean enabled() { return current != null; }
    static void cancel() {
        TestActionService service = current;
        if (service != null && (service.target != null || service.onCheck != null))
            service.stopSequence("Test cancelled.", FreefallPlan.CANCELLED);
    }

    static void cancelCheck() {
        if (current != null && current.onCheck != null) current.finishAction("Check cancelled.");
    }

    // The operator supplies the resource name here, never the peer or model.
    static void check(MainActivity owner, String goal, Consumer<String> done) {
        TestActionService service = current;
        if (service == null || service.target != null || service.onCheck != null) {
            done.accept("unavailable");
            return;
        }
        service.onCheck = done;
        service.main.postDelayed(() -> service.finishAction("Check expired."), 90000);
        try {
            android.widget.EditText id = new android.widget.EditText(owner);
            id.setHint("Local view ID, e.g. save_button");
            id.setSingleLine();
            id.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(80)});
            id.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO);
            LinearLayout inputs = new LinearLayout(owner);
            inputs.setOrientation(LinearLayout.VERTICAL);
            inputs.addView(id);
            android.widget.Spinner state = new android.widget.Spinner(owner);
            state.setAdapter(new android.widget.ArrayAdapter<>(owner, android.R.layout.simple_spinner_dropdown_item, assertions));
            inputs.addView(state);
            service.checkDialog = new AlertDialog.Builder(owner)
                    .setTitle("Read-only Android check")
                    .setMessage("Remote request (untrusted)\n“" + goal +
                            "”\n\nChoose a unique visible control in your own debug build and its expected state. No tap, text or screenshot will be sent. Review the result before sharing.")
                    .setView(inputs)
                    .setNegativeButton("Cancel", (d, i) -> cancelCheck())
                    .setOnCancelListener(d -> cancelCheck())
                    .setPositiveButton("Choose app", null).show();
            Button next = service.checkDialog.getButton(AlertDialog.BUTTON_POSITIVE);
            next.setFilterTouchesWhenObscured(true);
            next.setOnClickListener(v -> {
                if (service != current || service.onCheck != done) return;
                String name = id.getText().toString().trim();
                if (!name.matches("[a-zA-Z_][a-zA-Z0-9_]{0,79}")) {
                    id.setError("Enter a resource ID without a package name.");
                    return;
                }
                if (!owner.visibleForRun()) { cancelCheck(); return; }
                service.checkDialog.dismiss();
                service.checkDialog = null;
                try { service.pick(owner, name, assertions.get(state.getSelectedItemPosition()), "", "", null); }
                catch (RuntimeException unavailable) { service.finishAction("Check unavailable."); }
            });
        } catch (RuntimeException unavailable) {
            service.finishAction("Check unavailable.");
        }
    }

    @Override protected void onServiceConnected() {
        current = this;
        finishAction("Ready for a reviewed test.");
        MainActivity owner = PeerService.owner.get();
        if (owner != null) owner.checkAvailabilityChanged();
    }
    @Override public void onInterrupt() { finishAction("Test interrupted."); }
    @Override public void onDestroy() {
        if (current == this) current = null;
        finishAction("Test stopped.");
        MainActivity owner = PeerService.owner.get();
        if (owner != null) owner.checkAvailabilityChanged();
        super.onDestroy();
    }
    @Override public void onAccessibilityEvent(AccessibilityEvent event) {
        if (target == null || !target.equals(event.getPackageName())) return;
        try {
            if (expired()) { stopSequence("Test expired.", FreefallPlan.EXPIRED); return; }
            if (banner != null) {
                // Coalesce bursts without starving a pending lookup. Events can
                // wake a read, never a mutation.
                if (pendingRead != null) {
                    int wait = FreefallPlan.wakeDelay(SystemClock.uptimeMillis(), readAt, lastReadAt);
                    if (wait >= 0) scheduleRead(pendingRead, wait);
                }
                return;
            }
            showBanner();
        } catch (RuntimeException failure) {
            finishAction("Unable to show the test confirmation.");
        }
    }

    private static boolean eligible(ApplicationInfo info, Activity owner) {
        return info != null && info.enabled && !owner.getPackageName().equals(info.packageName)
                && (info.flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0
                && (info.flags & (ApplicationInfo.FLAG_SYSTEM | ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) == 0;
    }

    static void choose(Activity owner, String id, String op, String text, String after) {
        TestActionService service = current;
        if (service == null || service.onCheck != null) return;
        cancel();
        if (!id.matches("[a-zA-Z_][a-zA-Z0-9_]{0,79}") ||
                (!after.isEmpty() && !after.matches("[a-zA-Z_][a-zA-Z0-9_]{0,79}")) ||
                !List.of("tap","forward","backward","text","longPress","assert").contains(op) ||
                (op.equals("text") && (text.isEmpty() || text.length() > 100 ||
                        text.matches("(?s).*[\\p{Cc}\\p{Cf}].*")))) {
            result = "Enter a valid view ID and short sample text.";
            return;
        }
        service.pick(owner, id, op, text, after, null);
    }

    static FreefallPlan choosePlan(Activity owner, String script) {
        TestActionService service = current;
        if (service == null || service.onCheck != null) return null;
        cancel();
        try {
            FreefallPlan plan = new FreefallPlan(script);
            service.pick(owner, plan.step().id(), plan.step().operation(), "", "", plan);
            return plan;
        } catch (IllegalArgumentException error) {
            result = "Invalid test steps. Follow every action with a check.";
            return null;
        }
    }

    private void pick(Activity owner, String id, String op, String text, String after, FreefallPlan batch) {
        TestActionService service = this;
        Consumer<String> session = onCheck;
        PackageManager pm = owner.getPackageManager();
        Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        TreeSet<String> candidates = new TreeSet<>();
        for (ResolveInfo ri : pm.queryIntentActivities(launcher, 0)) {
            if (ri.activityInfo != null && ri.activityInfo.exported && eligible(ri.activityInfo.applicationInfo, owner))
                candidates.add(ri.activityInfo.packageName);
        }
        String[] packages = candidates.toArray(new String[0]);
        if (packages.length == 0) {
            if (session != null) finishAction("No debug apps available.");
            new AlertDialog.Builder(owner).setTitle("No test apps")
                    .setMessage("Install your own debuggable launcher app. System apps and release builds are excluded.")
                    .setPositiveButton("Close", null).show();
            return;
        }
        AlertDialog picker = new AlertDialog.Builder(owner).setTitle("Choose your debug test app")
                .setItems(packages, (dialog, index) -> {
                    if (service != current || owner.isFinishing() || owner.isDestroyed() || onCheck != session) return;
                    if (session != null) {
                        checkDialog = null;
                        if (!(owner instanceof MainActivity main) || !main.visibleForRun()) { cancelCheck(); return; }
                    }
                    String name = packages[index];
                    try {
                        ApplicationInfo app = pm.getApplicationInfo(name, 0);
                        Intent open = pm.getLaunchIntentForPackage(name);
                        if (!eligible(app, owner) || open == null || open.getComponent() == null ||
                                !name.equals(open.getComponent().getPackageName())) {
                            service.finishAction("Test app unavailable.");
                            return;
                        }
                        if (session == null) cancel();
                        service.target = name;
                        service.plan = batch;
                        service.targetUid = app.uid;
                        service.operation = op;
                        service.sample = op.equals("text") ? text : "";
                        service.resource = name + ":id/" + id;
                        service.expected = after.isEmpty() ? "" : name + ":id/" + after;
                        service.expires = SystemClock.elapsedRealtime() + 30000;
                        service.restrictTo(name);
                        service.main.postDelayed(() -> service.stopSequence("Test expired.", FreefallPlan.EXPIRED), 30000);
                        result = "Waiting for review in the test app.";
                        owner.startActivity(open);
                    } catch (PackageManager.NameNotFoundException | RuntimeException error) {
                        service.finishAction("Could not open the test app.");
                    }
                }).setNegativeButton("Cancel", (dialog, which) -> {
                    if (session != null && session == onCheck) cancelCheck();
                }).setOnCancelListener(dialog -> {
                    if (session != null && session == onCheck) cancelCheck();
                }).show();
        picker.getListView().setFilterTouchesWhenObscured(true);
        if (session != null) checkDialog = picker;
    }

    private void restrictTo(String name) {
        AccessibilityServiceInfo info = getServiceInfo();
        info.packageNames = new String[]{name};
        info.eventTypes = AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED;
        if (plan != null || (expected != null && !expected.isEmpty()))
            info.eventTypes |= AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED |
                    AccessibilityEvent.TYPE_VIEW_SCROLLED | AccessibilityEvent.TYPE_VIEW_CLICKED;
        if (plan != null)
            info.eventTypes |= AccessibilityEvent.TYPE_VIEW_FOCUSED | AccessibilityEvent.TYPE_VIEW_SELECTED;
        info.notificationTimeout = info.eventTypes == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED ? 80 : 16;
        setServiceInfo(info);
    }

    private boolean expired() {
        return current != this || target == null || SystemClock.elapsedRealtime() >= expires
                || getSystemService(KeyguardManager.class).isKeyguardLocked();
    }

    private void showBanner() {
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.VERTICAL);
        bar.setBackgroundColor(Color.rgb(32, 32, 32));
        int gap = Math.round(10 * getResources().getDisplayMetrics().density);
        bar.setPadding(gap, gap, gap, gap);
        TextView description = new TextView(this);
        description.setTextColor(Color.WHITE);
        description.setText(plan != null ? "Mygent · " + target + "\nRun once? Actions may change data." + plan.review() :
                "Mygent test · " + (onCheck == null ? operation : "check visible and " + operation) + "\n" + resource +
                (sample.isEmpty() ? "" : "\nReplace with “" + sample + "”") +
                (expected.isEmpty() ? "" : "\nThen verify visible and enabled · " + expected));
        android.widget.ScrollView scroll = new android.widget.ScrollView(this);
        scroll.addView(description);
        int cap = getResources().getDisplayMetrics().heightPixels / 3;
        bar.addView(scroll, LinearLayout.LayoutParams.MATCH_PARENT, plan == null ? LinearLayout.LayoutParams.WRAP_CONTENT : cap);
        LinearLayout actions = new LinearLayout(this);
        bar.addView(actions);
        Button stop = new Button(this);
        stop.setText("Cancel");
        stop.setFilterTouchesWhenObscured(true);
        stop.setOnClickListener(v -> { if (bar == banner) stopSequence("Test cancelled.", FreefallPlan.CANCELLED); });
        actions.addView(stop);
        Button run = new Button(this);
        run.setText(onCheck == null ? "Run once" : "Check once");
        run.setFilterTouchesWhenObscured(true);
        run.setEnabled(false);
        // Avoid consuming the tap that opened the target app.
        main.postDelayed(() -> run.setEnabled(true), 700);
        run.setOnClickListener(v -> {
            if (bar != banner || !run.isEnabled()) return;
            run.setEnabled(false);
            if (plan != null) {
                plan.begin(SystemClock.elapsedRealtime());
                scroll.getLayoutParams().height = LinearLayout.LayoutParams.WRAP_CONTENT;
                scroll.requestLayout();
                advance(bar, description);
                return;
            }
            boolean ok = false;
            try { ok = perform(); }
            catch (RuntimeException | PackageManager.NameNotFoundException ignored) { }
            if (onCheck != null) {
                if (expired()) { finishAction("Check expired."); return; }
                String outcome = ok ? "pass" : "fail";
                if (!operation.equals("enabled")) outcome += ":" + operation;
                finishAction(ok ? "View check passed." : "View check failed.", outcome);
                android.widget.Toast.makeText(this, "Return to Mygent to review the result.",
                        android.widget.Toast.LENGTH_SHORT).show();
            } else if (ok && !expected.isEmpty()) {
                // Never replay the action. Only the read-only lookup may repeat.
                resource = expected;
                expected = sample = "";
                operation = "assert";
                description.setText("Mygent · Checking " + resource);
                verifyResult(bar, Math.min(expires, SystemClock.elapsedRealtime() + 5000), 16);
            } else if (ok && operation.equals("assert")) finishAction("PASS · One visible enabled control.");
            else finishAction(ok ? "The view accepted the action. Check the result in the test app."
                        : "Action declined. Check foreground app, view ID, action support and expiry.");
        });
        actions.addView(run);
        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_SECURE,
                PixelFormat.OPAQUE);
        params.gravity = Gravity.TOP;
        getSystemService(WindowManager.class).addView(bar, params);
        banner = bar;
    }

    private int observedWindow, failureCode;
    private String observedBounds;
    private AccessibilityNodeInfo settlingNode;
    private int nodeRevision;

    // A list can replace a child at identical coordinates. Check Android's
    // source identity as well as optional adapter-provided unique item IDs.
    private int revision(AccessibilityNodeInfo node) {
        if (settlingNode == null || !node.equals(settlingNode) ||
                (android.os.Build.VERSION.SDK_INT >= 33 &&
                        !java.util.Objects.equals(node.getUniqueId(), settlingNode.getUniqueId()))) {
            settlingNode = node;
            nodeRevision++;
        }
        return nodeRevision;
    }

    private String frame(AccessibilityNodeInfo node) {
        android.graphics.Rect rect = new android.graphics.Rect();
        node.getBoundsInScreen(rect);
        return rect.isEmpty() ? null : nodeRevision + ":" + rect.flattenToString();
    }

    private void scheduleRead(Runnable read, int delay) {
        if (pendingRead != null) main.removeCallbacks(pendingRead);
        pendingRead = read;
        readAt = SystemClock.uptimeMillis() + delay;
        main.postAtTime(read, readAt);
    }

    private void advance(LinearLayout bar, TextView description) {
        pendingRead = null;
        lastReadAt = SystemClock.uptimeMillis();
        if (bar != banner || plan == null) return;
        try {
            FreefallPlan.Step step = plan.step();
            String progress = plan.progress();
            String label = "Mygent · " + progress;
            if (!label.contentEquals(description.getText())) description.setText(label);
            resource = target + ":id/" + step.id();
            operation = step.operation();
            observedBounds = null;
            failureCode = 0;
            boolean ok = perform();
            if (expired()) { stopSequence("Test expired.", FreefallPlan.EXPIRED); return; }
            int delay = plan.observe(ok, SystemClock.elapsedRealtime(), observedWindow, observedBounds, failureCode);
            if (delay <= 0) {
                String summary = (delay == 0 ? "PASS" : "FAIL") + " · " + progress + " · " + plan.times() + " ms";
                finishAction(summary);
                android.widget.Toast.makeText(this, summary, android.widget.Toast.LENGTH_SHORT).show();
            } else if (plan.step().observes()) {
                scheduleRead(() -> advance(bar, description), delay);
            } else {
                main.postDelayed(() -> advance(bar, description), delay);
            }
        } catch (RuntimeException | PackageManager.NameNotFoundException error) {
            finishAction("Test stopped. Check the foreground, package and control. Inspect before retrying.");
        }
    }

    private void verifyResult(LinearLayout bar, long until, int interval) {
        pendingRead = null;
        lastReadAt = SystemClock.uptimeMillis();
        if (bar != banner) return;
        boolean pass = false;
        try {
            AccessibilityNodeInfo root = getRootInActiveWindow();
            if (expired() || root == null || !target.equals(root.getPackageName())) {
                finishAction("Action sent. Verification stopped because the foreground changed or the test expired.");
                return;
            }
            pass = perform();
        } catch (RuntimeException | PackageManager.NameNotFoundException failure) {
            finishAction("Action sent. Unable to verify the next screen.");
            return;
        }
        if (!pass && SystemClock.elapsedRealtime() < until) {
            scheduleRead(() -> verifyResult(bar, until, Math.min(interval * 2, 128)), interval);
            return;
        }
        String summary = pass ? "PASS · Expected control visible and enabled." :
                "FAIL · Expected control not verified. Inspect before retrying.";
        finishAction(summary);
        android.widget.Toast.makeText(this, summary, android.widget.Toast.LENGTH_SHORT).show();
    }

    private static boolean normalText(AccessibilityNodeInfo node) {
        int input = node.getInputType();
        return node.isEditable() && (input & InputType.TYPE_MASK_CLASS) == InputType.TYPE_CLASS_TEXT
                && (input & InputType.TYPE_MASK_VARIATION) == InputType.TYPE_TEXT_VARIATION_NORMAL;
    }

    private static boolean emptyField(AccessibilityNodeInfo node) {
        return normalText(node) && (node.isShowingHintText() || android.text.TextUtils.isEmpty(node.getText()));
    }

    private static FreefallPlan.Expansion expansion(AccessibilityNodeInfo node) {
        if (android.os.Build.VERSION.SDK_INT >= 36) {
            switch (node.getExpandedState()) {
                case AccessibilityNodeInfo.EXPANDED_STATE_FULL: return FreefallPlan.Expansion.FULL;
                case AccessibilityNodeInfo.EXPANDED_STATE_COLLAPSED: return FreefallPlan.Expansion.COLLAPSED;
                case AccessibilityNodeInfo.EXPANDED_STATE_PARTIAL: return FreefallPlan.Expansion.PARTIAL;
            }
        }
        var actions = node.getActionList();
        return FreefallPlan.Expansion.infer(
                actions.contains(AccessibilityNodeInfo.AccessibilityAction.ACTION_EXPAND),
                actions.contains(AccessibilityNodeInfo.AccessibilityAction.ACTION_COLLAPSE));
    }

    private boolean unavailable(int reason) {
        failureCode = reason;
        return false;
    }

    private boolean perform() throws PackageManager.NameNotFoundException {
        if (expired()) return false;
        ApplicationInfo app = getPackageManager().getApplicationInfo(target, 0);
        if (app.uid != targetUid || !app.enabled || (app.flags & ApplicationInfo.FLAG_DEBUGGABLE) == 0 ||
                (app.flags & (ApplicationInfo.FLAG_SYSTEM | ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) != 0) {
            if (plan != null) throw new IllegalStateException();
            return false;
        }
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null && plan != null && plan.step().observes()) return unavailable(FreefallPlan.WINDOW_CHANGED);
        if (root == null || !target.equals(root.getPackageName())) {
            if (plan != null) throw new IllegalStateException();
            return false;
        }
        List<AccessibilityNodeInfo> found = root.findAccessibilityNodeInfosByViewId(resource);
        if (plan != null && found.size() > 1) throw new IllegalStateException();
        if (plan != null && "gone".equals(operation)) {
            AccessibilityNodeInfo active = getRootInActiveWindow();
            if (active == null || active.getWindowId() != root.getWindowId() ||
                    !target.equals(active.getPackageName())) throw new IllegalStateException();
            observedWindow = active.getWindowId();
            return found.isEmpty() && active.isVisibleToUser() && active.getChildCount() > 0 && !expired();
        }
        if (found.size() != 1) return unavailable(FreefallPlan.NOT_FOUND);
        AccessibilityNodeInfo node = found.get(0);
        boolean reveal = plan != null && "showOnScreen".equals(operation) && !plan.requiresRecheck();
        if (!node.refresh() || (!node.isVisibleToUser() && !reveal)) return unavailable(FreefallPlan.UNAVAILABLE);
        if (!target.equals(node.getPackageName()) || !resource.equals(node.getViewIdResourceName()) ||
                node.getWindowId() != root.getWindowId() || node.isPassword() ||
                (android.os.Build.VERSION.SDK_INT >= 34 && node.isAccessibilityDataSensitive())) {
            if (plan != null) throw new IllegalStateException();
            return false;
        }
        if (plan != null && !plan.matchesSource(node.getWindowId(), revision(node)))
            return unavailable(FreefallPlan.REPLACED);
        if (onCheck != null || "assert".equals(operation) || assertions.contains(operation) ||
                (plan != null && plan.step().observes())) {
            AccessibilityNodeInfo active = getRootInActiveWindow();
            boolean matches = switch (operation) {
                case "expanded" -> expansion(node) == FreefallPlan.Expansion.FULL;
                case "collapsed" -> expansion(node) == FreefallPlan.Expansion.COLLAPSED;
                case "progress" -> {
                    var range = node.getRangeInfo();
                    yield plan != null && range != null && plan.step().accepts(
                            range.getMin(), range.getMax(), range.getCurrent()) &&
                            range.getCurrent() == plan.step().value();
                }
                case "visible" -> true;
                case "ready", "stable" -> {
                    observedWindow = root.getWindowId();
                    observedBounds = frame(node);
                    yield observedBounds != null && ("stable".equals(operation) || node.isEnabled() && node.isClickable());
                }
                case "focused" -> node.isFocused();
                case "editable" -> normalText(node);
                case "empty" -> emptyField(node);
                case "matchesSample" -> normalText(node) && !node.isShowingHintText()
                        && android.text.TextUtils.equals(node.getText(), FreefallPlan.SAMPLE);
                case "assert", "enabled" -> node.isEnabled();
                case "disabled" -> !node.isEnabled();
                case "checked" -> node.isCheckable() && node.isChecked();
                case "unchecked" -> node.isCheckable() && !node.isChecked();
                case "selected" -> node.isSelected();
                case "unselected" -> !node.isSelected();
                case "unfocused" -> !node.isFocused();
                default -> false;
            };
            boolean bound = !expired() && active != null && active.getWindowId() == root.getWindowId()
                    && target.equals(active.getPackageName());
            if (plan != null && !bound) throw new IllegalStateException();
            return matches && bound;
        }
        if (!node.isEnabled()) return unavailable(FreefallPlan.DISABLED);
        int action;
        boolean alreadySet = false;
        Bundle options = new Bundle();
        switch (operation) {
            case "showOnScreen" -> {
                var show = AccessibilityNodeInfo.AccessibilityAction.ACTION_SHOW_ON_SCREEN;
                alreadySet = node.isVisibleToUser() && frame(node) != null;
                if (plan == null || (!alreadySet && !node.getActionList().contains(show)))
                    return unavailable(FreefallPlan.UNSUPPORTED);
                action = show.getId();
            }
            case "expand", "collapse" -> {
                if (plan == null) return false;
                boolean expand = operation.equals("expand");
                var change = expand ? AccessibilityNodeInfo.AccessibilityAction.ACTION_EXPAND
                        : AccessibilityNodeInfo.AccessibilityAction.ACTION_COLLAPSE;
                var next = expansion(node).request(expand, node.getActionList().contains(change));
                if (next == FreefallPlan.Transition.UNSUPPORTED) return unavailable(FreefallPlan.UNSUPPORTED);
                alreadySet = next == FreefallPlan.Transition.SATISFIED;
                action = change.getId();
            }
            case "scrollTo" -> {
                var collection = node.getCollectionInfo();
                var jump = AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_TO_POSITION;
                if (plan == null || collection == null || !node.getActionList().contains(jump) ||
                        !plan.step().inside(collection.getRowCount(), collection.getColumnCount()))
                    return unavailable(FreefallPlan.UNSUPPORTED);
                options.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_ROW_INT, plan.step().value());
                options.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_COLUMN_INT, plan.step().column());
                action = jump.getId();
            }
            case "setProgress" -> {
                var range = node.getRangeInfo();
                if (plan == null || range == null || !plan.step().accepts(
                        range.getMin(), range.getMax(), range.getCurrent()))
                    return unavailable(FreefallPlan.UNSUPPORTED);
                var set = AccessibilityNodeInfo.AccessibilityAction.ACTION_SET_PROGRESS;
                alreadySet = range.getCurrent() == plan.step().value();
                if (!alreadySet && !node.getActionList().contains(set))
                    return unavailable(FreefallPlan.UNSUPPORTED);
                action = set.getId();
                options.putFloat(AccessibilityNodeInfo.ACTION_ARGUMENT_PROGRESS_VALUE, plan.step().value());
            }
            case "check", "uncheck" -> {
                if (plan == null) return false;
                FreefallPlan.Toggle next = plan.step().toggle(node.isCheckable(), node.isChecked(),
                        node.isClickable() && node.getActionList().contains(
                                AccessibilityNodeInfo.AccessibilityAction.ACTION_CLICK));
                if (next == FreefallPlan.Toggle.UNSUPPORTED) return unavailable(FreefallPlan.UNSUPPORTED);
                alreadySet = next == FreefallPlan.Toggle.SATISFIED;
                action = AccessibilityNodeInfo.ACTION_CLICK;
            }
            case "focus", "blur", "select", "deselect" -> {
                AccessibilityNodeInfo.AccessibilityAction requested = switch (operation) {
                    case "focus" -> AccessibilityNodeInfo.AccessibilityAction.ACTION_FOCUS;
                    case "blur" -> AccessibilityNodeInfo.AccessibilityAction.ACTION_CLEAR_FOCUS;
                    case "select" -> AccessibilityNodeInfo.AccessibilityAction.ACTION_SELECT;
                    default -> AccessibilityNodeInfo.AccessibilityAction.ACTION_CLEAR_SELECTION;
                };
                if (plan == null) return false;
                boolean focus = operation.equals("focus") || operation.equals("blur");
                var actions = node.getActionList();
                var next = plan.step().transition(focus ? node.isFocused() : node.isSelected(),
                        actions.contains(requested), focus ? node.isFocusable() :
                                actions.contains(AccessibilityNodeInfo.AccessibilityAction.ACTION_SELECT));
                if (next == FreefallPlan.Transition.UNSUPPORTED)
                    return unavailable(FreefallPlan.UNSUPPORTED);
                alreadySet = next == FreefallPlan.Transition.SATISFIED;
                action = requested.getId();
            }
            case "tap" -> action = AccessibilityNodeInfo.ACTION_CLICK;
            case "longPress" -> action = AccessibilityNodeInfo.ACTION_LONG_CLICK;
            case "forward" -> action = AccessibilityNodeInfo.ACTION_SCROLL_FORWARD;
            case "backward" -> action = AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD;
            case "scrollUp" -> action = AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_UP.getId();
            case "scrollDown" -> action = AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_DOWN.getId();
            case "scrollLeft" -> action = AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_LEFT.getId();
            case "scrollRight" -> action = AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_RIGHT.getId();
            case "text", "fillSample" -> {
                boolean fixed = operation.equals("fillSample");
                if (fixed ? plan == null || !emptyField(node) : !normalText(node)) return unavailable(FreefallPlan.FIELD_CHANGED);
                action = AccessibilityNodeInfo.ACTION_SET_TEXT;
                options.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, fixed ? FreefallPlan.SAMPLE : sample);
            }
            default -> { return false; }
        }
        AccessibilityNodeInfo active = getRootInActiveWindow();
        if (expired() || active == null || active.getWindowId() != root.getWindowId() ||
                !target.equals(active.getPackageName())) return unavailable(FreefallPlan.WINDOW_CHANGED);
        if (plan != null && plan.requiresRecheck() &&
                !plan.unchanged(node.getWindowId(), frame(node), node.isClickable()))
            return unavailable(FreefallPlan.TARGET_CHANGED);
        // Preserve the window check and the subsequent assertion even on a no-op.
        return alreadySet || node.performAction(action, options);
    }

    private void stopSequence(String message, int reason) {
        if (plan != null) plan.interrupt(reason, SystemClock.elapsedRealtime());
        finishAction(message);
    }

    private void finishAction(String message) {
        finishAction(message, "cancelled");
    }

    private void finishAction(String message, String outcome) {
        Consumer<String> callback = onCheck;
        onCheck = null;
        if (checkDialog != null) {
            try { checkDialog.dismiss(); } catch (RuntimeException ignored) { }
            checkDialog = null;
        }
        main.removeCallbacksAndMessages(null);
        pendingRead = null;
        if (plan != null) plan.interrupt(FreefallPlan.INTERRUPTED, SystemClock.elapsedRealtime());
        plan = null;
        settlingNode = null;
        observedBounds = null;
        nodeRevision = 0;
        result = message;
        target = resource = operation = sample = expected = null;
        if (banner != null) {
            try { getSystemService(WindowManager.class).removeViewImmediate(banner); }
            catch (RuntimeException ignored) { }
            banner = null;
        }
        if (current == this) {
            try { restrictTo(getPackageName()); }
            catch (RuntimeException ignored) { disableSelf(); }
        }
        if (callback != null) callback.accept(outcome);
    }
}
