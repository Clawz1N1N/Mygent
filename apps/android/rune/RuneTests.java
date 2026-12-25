package local.mygent.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.os.Bundle;
import android.provider.Settings;
import android.text.InputFilter;
import android.text.InputType;
import android.view.View;
import android.widget.*;

/** Local-only device tests from Rune. Intent data never supplies the plan or target. */
public final class RuneTests extends Activity {
    private static native String takePlan(long ticket);
    private static native int addResult(long ticket, int total, int passed, long millis, int interruption,
                                        int origin, int failure, int slowest, long peak);
    private FreefallPlan reviewed;
    private Button report;
    private long ticket;
    private String original;
    private boolean edited;
    private static final String[] LABELS = {
        "Find view", "Tap", "Long press", "Scroll forward", "Scroll backward", "Enter text", "Freefall sequence"
    };
    private static final String[] ACTIONS = {"assert", "tap", "longPress", "forward", "backward", "text", "batch"};
    private LinearLayout body;
    private TextView status;
    private Button settings, run;
    private Spinner action;
    private EditText id, sample, expected, plan;
    private int actionIndex;

    // takePlan consumes a single-use Rune ticket. Keep the same plan object
    // across rotation so a running test can finish and still report its result.
    // No Activity references, saved-instance bundle or sample text.
    private record Review(long ticket, String original, FreefallPlan reviewed, boolean edited,
                          String script, int selection) {}

    @Override public Object onRetainNonConfigurationInstance() {
        return new Review(ticket, original, reviewed, edited, plan.getText().toString(),
                action.getSelectedItemPosition());
    }

    private TextView label(String value) {
        TextView v = new TextView(this);
        v.setText(value);
        v.setTextSize(16);
        body.addView(v);
        return v;
    }

    private EditText field(String hint, int length, int lines) {
        EditText v = new EditText(this);
        v.setHint(hint);
        v.setSingleLine(lines == 1);
        v.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS |
                (lines > 1 ? InputType.TYPE_TEXT_FLAG_MULTI_LINE : 0));
        v.setMinLines(lines);
        v.setFilters(new InputFilter[]{new InputFilter.LengthFilter(length)});
        v.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        v.setSaveEnabled(false);
        body.addView(v);
        return v;
    }

    private Button button(String label, Runnable onTap) {
        Button b = new Button(this);
        b.setAllCaps(false);
        b.setText(label);
        b.setFilterTouchesWhenObscured(true);
        b.setOnClickListener(v -> onTap.run());
        body.addView(b);
        return b;
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        ScrollView scroll = new ScrollView(this);
        scroll.setFitsSystemWindows(true);
        body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        int gap = Math.round(20 * getResources().getDisplayMetrics().density);
        body.setPadding(gap, gap, gap, gap);
        scroll.addView(body);
        label("Device tests").setTextSize(24);
        label("Choose your own debug app and review each test on its screen. Return here for results.");
        status = label("");
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        settings = button("Open accessibility settings", () -> {
            try { startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)); }
            catch (ActivityNotFoundException e) { status.setText("Open Accessibility in Android settings."); }
        });
        action = new Spinner(this);
        action.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, LABELS));
        body.addView(action);
        id = field("View resource ID", 80, 1);
        sample = field("Sample text only, no secrets", 100, 1);
        expected = field("Expected view ID after action (optional)", 80, 1);
        TextView guide = label("At least two lines. Keep within 16 KiB and the 30-second session. Write one operation and view ID per line. Follow tap, longPress, forward, backward, scrollUp, scrollDown, scrollLeft or scrollRight with visible, enabled, disabled, checked, unchecked, selected or gone. Other checks include focused, editable and empty. Use focus then focused, blur then unfocused, select then selected, or deselect then unselected on consecutive lines with the same ID. If focus or selection already matches on a supported control, only verify it. Changes require matching Android accessibility actions. For enabled checkable controls use check then checked or uncheck then unchecked on the same ID. This skips the click if the state already matches, otherwise clicks once and verifies the result. Never retry a failed click automatically. For an offscreen control already exposed by the accessibility tree use showOnScreen then stable on the same ID. This scrolls once if needed. To expand or collapse a control pair expand then expanded or collapse then collapsed on the same ID. Skip a change when already satisfied. These operations require matching Android accessibility support. For collections that support direct positioning use scrollTo ID ROW COLUMN with zero-based integers inside the reported dimensions, then visible, stable or ready with a different ID unique to the target item. For sliders use setProgress ID VALUE then progress ID VALUE with the same ID and integer value in the actual range (absolute value up to 16777216). Skip the write if already correct. Use progress ID VALUE alone to observe. Use ready before tapping to wait up to 10 seconds for a stable enabled button. Use stable to wait for a visible control even if not clickable. Immediately following actions on the same ID recheck its window, identity and bounds. For blank text fields use empty, fillSample, matchesSample on consecutive lines with the same ID. This writes Mygent test. Use gone only after interacting with or observing that ID.");
        plan = field("tap save_button\nenabled saved", FreefallPlan.SCRIPT_LIMIT, 4);
        action.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override public void onItemSelected(AdapterView<?> list, View view, int i, long key) {
                actionIndex = i;
                String op = ACTIONS[i];
                boolean batch = op.equals("batch");
                id.setVisibility(batch ? View.GONE : View.VISIBLE);
                sample.setVisibility(op.equals("text") ? View.VISIBLE : View.GONE);
                expected.setVisibility(batch || op.equals("assert") ? View.GONE : View.VISIBLE);
                guide.setVisibility(batch ? View.VISIBLE : View.GONE);
                plan.setVisibility(guide.getVisibility());
            }
            @Override public void onNothingSelected(AdapterView<?> list) { run.setEnabled(false); }
        });
        run = button("Choose test app", this::review);
        if (getLastNonConfigurationInstance() instanceof Review prior) {
            ticket = prior.ticket();
            original = prior.original();
            reviewed = prior.reviewed();
            edited = prior.edited();
            plan.setText(prior.script());
            if (prior.selection() >= 0) action.setSelection(prior.selection());
            if (ticket != 0) reviewHint();
        } else if (getIntent().hasExtra("reviewTicket")) {
            try {
                long requested = getIntent().getLongExtra("reviewTicket", 0);
                String draft = takePlan(requested);
                if (!"".equals(draft)) {
                    new FreefallPlan(draft);
                    original = draft;
                    plan.setText(draft);
                    action.setSelection(ACTIONS.length - 1);
                }
                ticket = requested;
                reviewHint();
            } catch (IllegalArgumentException | UnsatisfiedLinkError unavailable) {
                label("Draft unavailable or expired. Return to Rune to request a fresh review.");
            }
        }
        report = button("Add test summary to chat draft", () -> {
            if (ticket == 0 || reviewed == null || !reviewed.complete()) return;
            if (addResult(ticket, reviewed.total(), reviewed.passed(), reviewed.elapsed(),
                    reviewed.interruption(), original == null ? 2 : edited ? 1 : 0,
                    reviewed.failure(), reviewed.slowest(), reviewed.peak()) == 1) {
                reviewed = null;
                finish();
            } else status.setText("The original review is no longer active.");
        });
        report.setVisibility(View.GONE);
        button("Refresh status", this::refresh);
        button("Stop active test", () -> { TestActionService.cancel(); refresh(); });
        button("Return to Rune", this::finish);
        setContentView(scroll);
    }

    private void reviewHint() {
        label(original == null ? "Create a Freefall sequence to add its result to the current chat draft." :
                "Draft from chat. Review every gesture and expected result before choosing your test app.");
    }

    private void review() {
        if (!hasWindowFocus() || isFinishing()) return;
        String op = ACTIONS[actionIndex];
        if (op.equals("batch")) {
            String script = plan.getText().toString();
            try { new FreefallPlan(script); }
            catch (IllegalArgumentException e) { plan.setError("Check view IDs and add an assertion after each action."); return; }
            edited = original != null && !script.equals(original);
            reviewed = TestActionService.choosePlan(this, script);
        } else {
            reviewed = null;
            String name = id.getText().toString().trim();
            String after = op.equals("assert") ? "" : expected.getText().toString().trim();
            String text = op.equals("text") ? sample.getText().toString() : "";
            TestActionService.choose(this, name, op, text, after);
        }
        refresh();
    }

    private void refresh() {
        boolean available = TestActionService.enabled();
        run.setEnabled(available);
        settings.setVisibility(available ? View.GONE : View.VISIBLE);
        report.setVisibility(ticket != 0 && reviewed != null && reviewed.complete() ? View.VISIBLE : View.GONE);
        if (ticket != 0 && reviewed != null && reviewed.complete()) {
            String end = switch (reviewed.interruption()) {
                case FreefallPlan.CANCELLED -> "Cancelled";
                case FreefallPlan.EXPIRED -> "Time expired";
                case FreefallPlan.INTERRUPTED -> "Interrupted";
                default -> reviewed.passed() == reviewed.total() ? "PASS" : "FAIL";
            };
            status.setText(end + " · " + reviewed.passed() + "/" + reviewed.total() + " steps passed · "
                    + reviewed.elapsed() + " ms" + (edited ? " · edited plan" : "") + reviewed.diagnostics()
                    + (reviewed.interruption() == 0 ? "" : "\nInspect the app before retrying. The last action may have run."));
        } else status.setText(TestActionService.status());
    }

    @Override protected void onResume() {
        super.onResume();
        refresh();
    }
}
