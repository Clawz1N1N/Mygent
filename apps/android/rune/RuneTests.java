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
        TextView guide = label("At least two lines. Keep within 16 KiB and the 30-second session. Write one operation and view ID per line. Follow tap, longPress, forward, backward, scrollUp, scrollDown, scrollLeft or scrollRight with visible, enabled, disabled, checked, unchecked, selected or gone. Use gone only after interacting with or observing that ID.");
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
        button("Refresh status", this::refresh);
        button("Stop active test", () -> { TestActionService.cancel(); refresh(); });
        button("Return to Rune", this::finish);
        setContentView(scroll);
    }

    private void review() {
        if (!hasWindowFocus() || isFinishing()) return;
        String op = ACTIONS[actionIndex];
        if (op.equals("batch")) {
            String script = plan.getText().toString();
            try { new FreefallPlan(script); }
            catch (IllegalArgumentException e) { plan.setError("Check view IDs and add an assertion after each action."); return; }
            TestActionService.choosePlan(this, script);
        } else {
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
        status.setText(TestActionService.status());
    }

    @Override protected void onResume() {
        super.onResume();
        refresh();
    }
}
