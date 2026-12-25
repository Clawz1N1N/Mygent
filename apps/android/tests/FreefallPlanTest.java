package local.mygent.app;

public final class FreefallPlanTest {
    static void check(boolean ok) { if (!ok) throw new AssertionError(); }
    static void invalid(String input) {
        try { new FreefallPlan(input); throw new AssertionError(input); }
        catch (IllegalArgumentException expected) {}
    }
    static void stopped(FreefallPlan plan) {
        try { plan.step(); throw new AssertionError(); }
        catch (IllegalStateException expected) {}
        try { plan.begin(0); throw new AssertionError(); }
        catch (IllegalStateException expected) {}
    }
    public static void main(String[] args) {
        for (String bad : new String[]{"showOnScreen x\nstable y", "showOnScreen x\nvisible x",
                "expand x\nexpanded y", "collapse x\nexpanded x", "collapse x\nvisible x",
                "tap x\nexpand x\nexpanded x", "expand x\ncollapse x\ncollapsed x"}) invalid(bad);
        check(FreefallPlan.Expansion.infer(true, true) == FreefallPlan.Expansion.UNKNOWN);
        check(FreefallPlan.Expansion.infer(false, false) == FreefallPlan.Expansion.UNKNOWN);
        check(FreefallPlan.Expansion.infer(true, false) == FreefallPlan.Expansion.COLLAPSED);
        check(FreefallPlan.Expansion.infer(false, true) == FreefallPlan.Expansion.FULL);
        for (boolean expand : new boolean[]{false, true}) {
            var desired = expand ? FreefallPlan.Expansion.FULL : FreefallPlan.Expansion.COLLAPSED;
            for (var state : FreefallPlan.Expansion.values()) {
                check(state.request(expand, true) == (state == desired ?
                        FreefallPlan.Transition.SATISFIED : FreefallPlan.Transition.PERFORM));
                check(state.request(expand, false) == (state == desired ?
                        FreefallPlan.Transition.SATISFIED : FreefallPlan.Transition.UNSUPPORTED));
            }
        }
        FreefallPlan reveal = new FreefallPlan("showOnScreen item\nstable item\nexpand item\nexpanded item\ncollapse item\ncollapsed item");
        reveal.begin(0);
        check(reveal.matchesSource(3, 1) && reveal.observe(true, 1, 3) > 0);
        check(reveal.matchesSource(3, 1) && reveal.observe(true, 20, 3, "moving") > 0);
        check(reveal.observe(true, 116, 3, "still") > 0 && reveal.passed() == 1);
        check(reveal.observe(true, 212, 3, "still") > 0 && reveal.passed() == 2);
        check(reveal.requiresRecheck() && !reveal.unchanged(3, "moved", true));
        check(reveal.unchanged(3, "still", false) && reveal.observe(true, 228, 3) > 0);
        check(reveal.observe(false, 245, 3) > 0 && reveal.step().operation().equals("expanded"));
        check(reveal.observe(true, 277, 3) > 0 && reveal.observe(true, 293, 3) > 0);
        check(reveal.observe(true, 309, 3) == 0 && reveal.passed() == 6);
        for (String op : new String[]{"expand x\nexpanded x", "collapse x\ncollapsed x", "showOnScreen x\nstable x"}) {
            FreefallPlan unsupported = new FreefallPlan(op);
            unsupported.begin(0);
            check(unsupported.observe(false, 3, 1, null, FreefallPlan.UNSUPPORTED) == -1);
            check(unsupported.failure() == FreefallPlan.UNSUPPORTED);
            stopped(unsupported);
        }
        for (String script : new String[]{"select x\nselected x", "deselect x\nunselected x",
                "expand x\nexpanded x", "collapse x\ncollapsed x", "showOnScreen x\nstable x",
                "focus x\nfocused x", "blur x\nunfocused x", "check x\nchecked x",
                "uncheck x\nunchecked x", "setProgress x 40\nprogress x 40",
                "empty x\nfillSample x\nmatchesSample x"}) {
            FreefallPlan bound = new FreefallPlan(script);
            bound.begin(0);
            check(bound.matchesSource(5, 12));
            check(bound.observe(true, 4, 5) > 0);
            if (script.startsWith("empty")) {
                check(!bound.matchesSource(5, 13) && !bound.matchesSource(6, 12));
                check(bound.matchesSource(5, 12));
                check(bound.observe(true, 8, 5) > 0);
            }
            check(bound.matchesSource(5, 12));
            check(bound.observe(false, 24, 5) > 0); // state has not settled
            check(!bound.matchesSource(5, 13) && !bound.matchesSource(6, 12));
            check(bound.observe(false, 40, 5, null, FreefallPlan.REPLACED) == -1);
            check(bound.failure() == 10 && bound.diagnostics().contains("replaced"));
            stopped(bound);
        }
        FreefallPlan navigation = new FreefallPlan("tap next\nvisible detail");
        navigation.begin(0);
        check(navigation.matchesSource(1, 7) && navigation.observe(true, 5, 1) > 0);
        check(navigation.matchesSource(2, 8) && navigation.observe(true, 10, 2) == 0);
        for (String bad : new String[]{"-1 0", "0 -1", "1", "0 +1", "01 1", "0 2147483648", "1 2 3"})
            invalid("scrollTo grid " + bad + "\nvisible item");
        for (String bad : new String[]{"visible grid", "gone grid", "tap item", "enabled item"})
            invalid("scrollTo grid 1 0\n" + bad);
        FreefallPlan jump = new FreefallPlan("scrollTo grid 20 1\nvisible item");
        check(jump.review().equals("\nscrollTo grid 20 1\nvisible item"));
        check(jump.step().inside(21,2) && !jump.step().inside(20,2) && !jump.step().inside(21,1));
        check(!jump.step().inside(-1,2) && !jump.step().inside(21,0));
        jump.begin(0);
        check(jump.observe(true,1,1)>0 && jump.observe(false,17,1)>0);
        check(jump.step().operation().equals("visible") && jump.observe(true,48,1)==0);
        FreefallPlan invalidJump = new FreefallPlan("scrollTo grid 0 0\nready item");
        invalidJump.begin(0);
        check(invalidJump.observe(false,1,1)==-1 && invalidJump.complete());
        check(FreefallPlan.wakeDelay(116, 228, 100) == 0);
        check(FreefallPlan.wakeDelay(103, 228, 100) == 5);
        check(FreefallPlan.wakeDelay(103, 108, 100) == -1);
        check(FreefallPlan.wakeDelay(110, 108, 100) == -1);
        for (String text : new String[]{null, "", "tap ok", "tap a\ntap b\nenabled c", "enabled a\ntap b",
                "tap a\nenabled A:b", "tap a\ntext b", "tap x\n\nenabled y", "enabled a\n".repeat(2000),
                "enabled a\nenabled " + "a".repeat(81)}) invalid(text);
        for (String x : new String[]{"1.5", "NaN", "01", "-0", "+1", "16777217", "-16777217", "5 6"})
            invalid("visible a\nprogress a " + x);
        invalid("setProgress a 8\nprogress b 8");
        invalid("setProgress a 8\nprogress a 7");
        invalid("setProgress a 8\nvisible a");
        invalid("setProgress a\nprogress a 8");
        FreefallPlan slider = new FreefallPlan("setProgress a -5\nprogress a -5");
        check(slider.review().equals("\nsetProgress a -5\nprogress a -5"));
        check(slider.step().accepts(-10, 0, -1));
        check(!slider.step().accepts(0, 10, 5));
        check(!slider.step().accepts(-10, Float.POSITIVE_INFINITY, 0));
        check(!slider.step().accepts(-10, 0, Float.NaN));
        slider.begin(0);
        check(slider.observe(true, 5, 1) > 0);
        check(slider.step().observes() && slider.observe(false, 21, 1) > 0);
        check(slider.observe(true, 60, 1) == 0);
        for (String direction : new String[]{"scrollUp","scrollDown","scrollLeft","scrollRight"}) {
            String step = direction+" list";
            invalid(step);
            invalid(step+"\ntap button\nenabled next");
            FreefallPlan scroll = new FreefallPlan(step+"\nvisible next");
            scroll.begin(0);
            check(!scroll.step().observes());
            check(scroll.observe(false, 1, 5) == -1);
            check(scroll.complete() && scroll.total() == 2 && scroll.passed() == 0 && scroll.elapsed() == 1);
            stopped(scroll);
        }
        for (int reason : new int[]{FreefallPlan.CANCELLED, FreefallPlan.EXPIRED, FreefallPlan.INTERRUPTED}) {
            FreefallPlan partial = new FreefallPlan("tap save\nvisible saved");
            partial.interrupt(reason, 50);
            check(!partial.complete());
            partial.begin(100);
            check(partial.observe(true, 102, 5) > 0);
            partial.interrupt(reason, 115);
            partial.interrupt(FreefallPlan.INTERRUPTED, 250);
            check(partial.complete() && partial.elapsed() == 15 && partial.passed() == 1 && partial.interruption() == reason);
            stopped(partial);
            try { partial.observe(true, 350, 5); throw new AssertionError(); }
            catch (IllegalStateException expected) {}
        }
        invalid("empty x\nfillSample y\nmatchesSample y");
        invalid("empty x\nfillSample x\nvisible x");
        invalid("visible x\nmatchesSample x");
        invalid("empty x\nfillSample x\nmatchesSample y");
        FreefallPlan form = new FreefallPlan("focused x\neditable x\nempty x\nfillSample x\nmatchesSample x");
        check(form.review().contains("fillSample x = Mygent test"));
        form.begin(0);
        for (int i=1; i<=3; i++) check(form.observe(true,i,1)>0);
        check(!form.step().observes());
        check(form.observe(true,4,1)>0 && form.step().observes());
        check(form.observe(false,5,1)>0 && form.step().operation().equals("matchesSample"));
        check(form.observe(true,21,1)==0);
        FreefallPlan async = new FreefallPlan("tap load\nready save\ntap save\nvisible done");
        async.begin(0);
        check(async.observe(true, 10, 1) > 0);
        check(async.observe(false, 3100, 1) > 0);
        check(async.observe(true, 3200, 1, "A") > 0);
        check(async.observe(true, 3300, 1, "B") > 0);
        check(async.observe(true, 3400, 2, "B") > 0);
        check(async.observe(false, 3450, 2) > 0);
        check(async.observe(true, 3500, 2, "B") > 0);
        check(async.observe(true, 3595, 2, "B") == 1 && async.passed() == 1);
        check(async.observe(true, 3596, 2, "B") == 16 && async.passed() == 2);
        check(async.requiresRecheck());
        check(async.unchanged(2, "B", true));
        check(!async.unchanged(2, "B", false));
        check(!async.unchanged(1, "B", true));
        check(!async.unchanged(2, "A", true));
        check(!async.unchanged(2, null, true));
        check(async.observe(true, 3612, 2) > 0 && async.observe(true, 3628, 2) == 0);
        FreefallPlan settled = new FreefallPlan("scrollTo grid 3 2\nstable slider\nsetProgress slider 30\nprogress slider 30");
        settled.begin(0);
        check(!settled.requiresRecheck() && settled.observe(true, 5, 4)>0);
        check(settled.observe(true, 10, 4, "1:rect")>0);
        check(settled.observe(true, 106, 4, "2:rect")>0 && settled.passed()==1);
        check(settled.observe(true, 202, 4, "2:rect")>0 && settled.passed()==2);
        check(settled.requiresRecheck() && settled.unchanged(4, "2:rect", false));
        check(!settled.unchanged(4, "3:rect", false));
        check(settled.observe(false, 220, 4, null, FreefallPlan.TARGET_CHANGED)==-1);
        check(settled.failure()==9 && settled.diagnostics().contains("No action sent"));
        stopped(settled);
        FreefallPlan other = new FreefallPlan("stable label\ntap submit\nvisible next");
        other.begin(0);
        check(other.observe(true, 5, 4, "1:rect")>0);
        check(other.observe(true, 101, 4, "1:rect")>0 && !other.requiresRecheck());
        FreefallPlan timeout = new FreefallPlan("ready save\nenabled save");
        timeout.begin(0);
        check(timeout.observe(true, 9999, 1, "A") == 1);
        check(timeout.observe(true, 10000, 1, "A") == -1);
        check(timeout.failure() == FreefallPlan.ASSERT_TIMEOUT && timeout.peak() == 10000);
        check(async.failure() == 0 && async.slowest() == 2 && async.peak() == 3586);
        FreefallPlan failed = new FreefallPlan("ready start\ntap start\nvisible finish");
        failed.begin(0);
        check(failed.observe(false, 5, 1, null, FreefallPlan.NOT_FOUND) > 0);
        check(failed.observe(true, 50, 1, "A") > 0 && failed.observe(true, 146, 1, "A") > 0);
        check(failed.failure() == 0);
        check(failed.observe(false, 166, 1, null, FreefallPlan.DISABLED) == -1);
        check(failed.failure() == FreefallPlan.DISABLED && failed.diagnostics().contains("Control disabled"));
        check(failed.slowest() == 1 && failed.peak() == 146);
        for (String[] pair : new String[][]{{"focus","focused"}, {"blur","unfocused"},
                {"check","checked"}, {"uncheck","unchecked"},
                {"select","selected"}, {"deselect","unselected"}}) {
            String command = pair[0] + " tab\n";
            invalid(command + pair[1] + " other");
            invalid(command + "visible tab");
            invalid(command + "tap tab\nvisible tab");
            FreefallPlan transition = new FreefallPlan(command + pair[1] + " tab");
            transition.begin(0);
            if (!pair[0].equals("check") && !pair[0].equals("uncheck")) {
                boolean desired = pair[0].equals("focus") || pair[0].equals("select");
                var step = transition.step();
                check(step.transition(desired, false, true) == FreefallPlan.Transition.SATISFIED);
                check(step.transition(desired, true, false) == FreefallPlan.Transition.SATISFIED);
                check(step.transition(!desired, false, true) == FreefallPlan.Transition.UNSUPPORTED);
                check(step.transition(!desired, true, false) == FreefallPlan.Transition.PERFORM);
                if (!desired)
                    check(step.transition(false, false, false) == FreefallPlan.Transition.UNSUPPORTED);
            }
            check(!transition.step().observes() && transition.observe(true, 10, 1) > 0);
            check(transition.step().observes() && transition.observe(false, 26, 1) > 0);
            check(transition.observe(true, 42, 1) == 0 && transition.passed() == 2);
            FreefallPlan unsupported = new FreefallPlan(command + pair[1] + " tab");
            unsupported.begin(0);
            check(unsupported.observe(false, 10, 1, null, FreefallPlan.UNSUPPORTED) == -1);
            check(unsupported.failure() == FreefallPlan.UNSUPPORTED && unsupported.passed() == 0);
        }
        // A delayed state change never causes a second click. Both initial states
        // converge to the requested value without touching a non-checkable node.
        for (boolean desired : new boolean[]{true, false}) {
            String scriptText = desired ? "check flag\nchecked flag" : "uncheck flag\nunchecked flag";
            FreefallPlan toggle = new FreefallPlan(scriptText);
            toggle.begin(0);
            check(toggle.step().toggle(false, desired, true) == FreefallPlan.Toggle.UNSUPPORTED);
            check(toggle.step().toggle(true, !desired, false) == FreefallPlan.Toggle.UNSUPPORTED);
            check(toggle.step().toggle(true, desired, false) == FreefallPlan.Toggle.SATISFIED);
            check(toggle.step().toggle(true, !desired, true) == FreefallPlan.Toggle.CLICK);
            check(toggle.observe(true, 10, 1) > 0);
            check(toggle.observe(false, 26, 1) > 0 && toggle.step().observes());
            check(toggle.observe(false, 90, 1) > 0 && toggle.step().observes());
            check(toggle.observe(true, 110, 1) == 0 && toggle.passed() == 2);
        }
        String extended = "tap save\nenabled saved\n".repeat(50);
        invalid(extended + "tap final");
        FreefallPlan large = new FreefallPlan(extended);
        large.begin(0);
        for (int i = 1; i <= 100; i++)
            check(large.observe(true, i * 16, 1) == (i == 100 ? 0 : 16));
        check(large.complete() && large.total() == 100 && large.passed() == 100 && large.elapsed() == 1600);
        large.interrupt(FreefallPlan.EXPIRED, 30000);
        check(large.interruption() == 0 && large.elapsed() == 1600);
        stopped(large);
        String script = "tap save\nenabled toggle\ntap toggle\nchecked toggle";
        FreefallPlan plan = new FreefallPlan(script.replace("\n", "\r\n"));
        check(plan.review().equals("\n"+script));
        plan.begin(0);
        check(plan.observe(true, 1, 5) == 16);
        check(plan.step().observes());
        check(plan.observe(false, 17, 5) == 16);
        check(plan.observe(false, 33, 5) == 32);
        check(plan.observe(true, 49, 5) == 16);
        check(plan.progress().equals("3/4 · tap toggle"));
        check(plan.observe(true, 65, 5) == 16);
        check(plan.observe(true, 81, 5) == 0);
        check(plan.times().equals("1 / 48 / 16 / 16"));
        stopped(plan);
        plan = new FreefallPlan(script);
        plan.begin(10);
        check(plan.observe(false, 11, 5) == -1);
        stopped(plan);
        plan = new FreefallPlan(script);
        plan.begin(0);
        check(plan.observe(true, 0, 5) > 0);
        long now = 16;
        while (now < 2500) {
            int delay = plan.observe(false, now, 5);
            check(delay > 0 && delay <= 128 && plan.step().id().equals("toggle"));
            now += delay;
        }
        check(now == 2500 && plan.observe(false, now, 5) == -1);
        stopped(plan);
        invalid("gone banner\nenabled ok");
        invalid("tap ok\ngone misspelled");
        plan = new FreefallPlan("visible banner\ntap ok\ngone banner");
        plan.begin(0);
        check(plan.observe(true, 1, 5) == 16 && plan.observe(true, 17, 5) == 16);
        check(plan.observe(true, 33, 5) > 0 && plan.observe(false, 49, 5) > 0);
        check(plan.observe(true, 130, 5) > 0 && plan.observe(true, 225, 5) > 0);
        check(plan.observe(true, 226, 6) > 0);
        check(plan.observe(true, 322, 6) == 0);
        stopped(plan);
        plan = new FreefallPlan("tap close\ngone close");
        plan.begin(0);
        check(plan.observe(true, 1, 5) == 16 && plan.observe(true, 2470, 5) > 0);
        check(plan.observe(true, 2501, 5) == -1);
        stopped(plan);
        System.out.println("FreefallPlan OK");
    }
}
