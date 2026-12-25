//! Native draft handoff. Never put chat text, package names or actions in a URL.
use super::*;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub(super) const GUIDE: &str = "\nOn Android, when asked to prepare a device test, use known resource ID names from the user's debug app. Ask for missing IDs. Offer one fenced mygent-android block with at least two lines within 16 KiB. Each line is one operation then one bare resource ID (ASCII letters, digits or underscore, no leading digit, max 80 characters). After every tap, longPress, forward, backward, scrollUp, scrollDown, scrollLeft or scrollRight require a visible, enabled, disabled, selected, checked, unchecked or gone assertion on the next line. Additional assertions are focused, editable and empty. Use focus then focused, blur then unfocused, select then selected, or deselect then unselected on consecutive lines with the same ID. These require matching Android accessibility actions. For enabled checkable controls use check then checked or uncheck then unchecked on the same ID. This skips the click if the state already matches, otherwise clicks once and verifies the result. Never retry a failed click automatically. For an offscreen control already exposed by the accessibility tree use showOnScreen then stable on the same ID. This scrolls once if needed. To expand or collapse a control pair expand then expanded or collapse then collapsed on the same ID. Skip a change when already satisfied. These operations require matching Android accessibility support. For collections that support direct positioning use scrollTo ID ROW COLUMN with zero-based integers inside the reported dimensions, then visible, stable or ready with a different ID unique to the target item. For sliders use setProgress ID VALUE then progress ID VALUE with the same ID and integer value in the actual range (absolute value up to 16777216). Skip the write if already correct. Use progress ID VALUE alone to observe. Use ready before tapping a control that loads asynchronously. It waits up to 10 seconds for a visible, enabled, clickable control with stable bounds in the same window. Use stable to wait for visible non-clickable controls too. For both ready and stable, an immediately following action on that ID checks the same window, control and bounds again and stops if changed. To test form entry use exactly three consecutive operations empty, fillSample, matchesSample with the same ID on each line. This writes the fixed literal Mygent test into an empty normal text field only. Use gone only for an ID referenced earlier. Plan for a 30-second session. Never include secrets. The user reviews the draft, selects the target app and approves execution separately. Wait for actual results before claiming success. A stopped sequence can return partial progress to the draft. If interrupted, inspect the state before proposing another gesture. Do not blindly replay potentially completed input.";

fn proposal(chat: &Chat) -> Option<&str> {
    let message = chat.local_tool_reply()?;
    let (prefix, rest) = message.content.split_once("```mygent-android")?;
    if (!prefix.is_empty() && !prefix.ends_with('\n')) || rest.contains("```mygent-android") {
        return None;
    }
    let rest = rest.strip_prefix('\r').unwrap_or(rest).strip_prefix('\n')?;
    let (plan, tail) = rest.split_once("\n```")?;
    let plan = plan.strip_suffix('\r').unwrap_or(plan);
    if plan.len() > 16384 || !tail.lines().next().unwrap_or("").trim().is_empty() {
        return None;
    }
    let mut seen = std::collections::HashSet::new();
    let mut need_check = false;
    let mut previous = None;
    let mut count = 0;
    for line in plan.lines() {
        let mut fields = line.split([' ', '\t']).filter(|v| !v.is_empty());
        let (op, id) = (fields.next()?, fields.next()?);
        if op == "scrollTo" {
            for _ in 0..2 {
                let raw = fields.next()?;
                let index = raw.parse::<i32>().ok()?;
                if index < 0 || index.to_string() != raw {
                    return None;
                }
            }
        }
        let value = if matches!(op, "setProgress" | "progress") {
            let raw = fields.next()?;
            let n = raw.parse::<i32>().ok()?;
            if n.unsigned_abs() > 1 << 24 || n.to_string() != raw {
                return None;
            }
            Some(n)
        } else {
            None
        };
        if fields.next().is_some()
            || id.len() > 80
            || id.as_bytes()[0].is_ascii_digit()
            || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
        {
            return None;
        }
        if let Some((action, field, expected_value)) = previous {
            if action == "scrollTo"
                && (field == id || !matches!(op, "visible" | "ready" | "stable"))
            {
                return None;
            }
            let expected = match action {
                "showOnScreen" => Some("stable"),
                "expand" => Some("expanded"),
                "collapse" => Some("collapsed"),
                "setProgress" => Some("progress"),
                "fillSample" => Some("matchesSample"),
                "check" => Some("checked"),
                "uncheck" => Some("unchecked"),
                "focus" => Some("focused"),
                "blur" => Some("unfocused"),
                "select" => Some("selected"),
                "deselect" => Some("unselected"),
                _ => None,
            };
            if expected.is_some_and(|check| op != check || id != field || value != expected_value) {
                return None;
            }
        }
        need_check = match op {
            "expanded" | "collapsed" | "progress" | "editable" | "focused" | "unfocused"
            | "unselected" | "empty" | "ready" | "stable" => false,
            "fillSample" if previous == Some(("empty", id, None)) => true,
            "matchesSample" if previous == Some(("fillSample", id, None)) => false,
            "showOnScreen" | "expand" | "collapse" | "setProgress" | "check" | "uncheck"
            | "focus" | "blur" | "select" | "deselect" | "tap" | "longPress" | "forward"
            | "backward" | "scrollUp" | "scrollDown" | "scrollLeft" | "scrollRight"
            | "scrollTo"
                if !need_check =>
            {
                true
            }
            "visible" | "enabled" | "disabled" | "selected" | "checked" | "unchecked" => false,
            "gone" if seen.contains(id) => false,
            _ => return None,
        };
        previous = Some((op, id, value));
        seen.insert(id);
        count += 1;
    }
    (count >= 2 && !need_check).then_some(plan)
}

struct Draft {
    ticket: i64,
    time: Instant,
    text: String,
}
static SLOT: Mutex<Option<Draft>> = Mutex::new(None);

fn take(slot: &Mutex<Option<Draft>>, ticket: i64) -> Option<String> {
    let mut value = slot.lock().ok()?;
    if value.as_ref()?.ticket != ticket {
        return None;
    }
    let draft = value.take()?;
    (draft.time.elapsed() < Duration::from_secs(30)).then_some(draft.text)
}

#[cfg(target_os = "android")]
#[unsafe(no_mangle)]
pub extern "system" fn Java_local_mygent_app_RuneTests_takePlan(
    env: jni::JNIEnv,
    _class: jni::objects::JClass,
    ticket: jni::sys::jlong,
) -> jni::sys::jstring {
    take(&SLOT, ticket)
        .and_then(|text| env.new_string(text).ok())
        .map_or(std::ptr::null_mut(), |s| s.into_raw())
}

fn report(total: i32, passed: i32, elapsed: i64, interruption: i32, edited: i32) -> Option<String> {
    if total < 2 || passed < 0 || passed > total || elapsed < 0 {
        return None;
    }
    let plan = match edited {
        0 => "original chat plan",
        1 => "edited plan",
        2 => "manual plan",
        _ => return None,
    };
    let outcome = if interruption != 0 {
        if passed == total {
            return None;
        }
        let reason = match interruption {
            1 => "cancelled",
            2 => "expired",
            3 => "interrupted",
            _ => return None,
        };
        format!(
            "STOPPED · {reason} · {passed}/{total} steps passed. Step {} may have run. Verify before retrying.",
            passed + 1
        )
    } else if total == passed {
        format!("PASS · all {total} steps")
    } else {
        format!(
            "FAIL at step {}/{total} · {passed} passed · {} not run",
            passed + 1,
            total - passed - 1
        )
    };
    Some(format!("Android · {plan}\n{outcome} · {elapsed} ms"))
}

fn diagnostics(
    failure: i32,
    measured: i32,
    slowest: i32,
    peak: i64,
    elapsed: i64,
) -> Option<String> {
    let timing = super::review_result::timing(
        measured.try_into().ok()?,
        slowest.try_into().ok()?,
        peak.try_into().ok()?,
        elapsed.try_into().ok()?,
    )?;
    let reason = match failure {
        0 => "",
        1 => "\nExpected state timed out.",
        2 => "\nAction not confirmed. Inspect before retrying.",
        3 => "\nControl not found.",
        4 => "\nControl hidden or stale.",
        5 => "\nControl disabled.",
        6 => "\nField no longer empty or editable.",
        7 => "\nTarget window unavailable.",
        8 => "\nControl does not support this action in its current state.",
        9 => "\nControl moved or changed after settling. No action sent for this step.",
        10 => "\nControl replaced during a state change. Inspect before retrying.",
        _ => return None,
    };
    Some(format!("{reason}{timing}"))
}
#[cfg(target_os = "android")]
#[unsafe(no_mangle)]
pub extern "system" fn Java_local_mygent_app_RuneTests_addResult(
    _env: jni::JNIEnv,
    _class: jni::objects::JClass,
    ticket: i64,
    total: i32,
    passed: i32,
    elapsed: i64,
    interruption: i32,
    edited: i32,
    failure: i32,
    slowest: i32,
    peak: i64,
) -> i32 {
    let Some(mut text) = report(total, passed, elapsed, interruption, edited) else {
        return 0;
    };
    let failed = interruption == 0 && passed < total;
    if failed != (failure != 0) {
        return 0;
    }
    let measured = passed + i32::from(failed);
    let Some(details) = diagnostics(failure, measured, slowest, peak, elapsed) else {
        return 0;
    };
    text.push_str(&details);
    super::review_result::deliver(ticket as u64, text)
}
pub(super) fn tools(s: &State) -> El {
    let name = if proposal(&s.chats[s.active]).is_some() {
        "Device tests · Review plan"
    } else {
        "Device tests"
    };
    button("native-tests", name, false, s.dark, |_| {}).on_press(
        |s: &mut State, tx: &mut rune::Tx| {
            let Ok(mut slot) = SLOT.lock() else { return };
            let ticket = super::review_result::register(s) as i64;
            *slot = Some(Draft {
                ticket,
                time: Instant::now(),
                text: proposal(&s.chats[s.active]).unwrap_or_default().to_owned(),
            });
            drop(slot);
            let result =
                tx.open_url_redacted(&format!("https://mygent.invalid/tests#{ticket:016x}"));
            if result.is_err() {
                take(&SLOT, ticket);
                s.chats[s.active].error = "Device tests unavailable.".into()
            }
        },
    )
}

#[test]
fn reviewed_android_steps() {
    assert!(report(2, 3, 15, 0, 0).is_none());
    assert!(report(2, 1, -1, 0, 0).is_none());
    assert!(report(3, 1, 25, 0, 0).unwrap().contains("FAIL at step 2/3"));
    assert!(report(3, 3, 25, 0, 0).unwrap().contains("PASS"));
    let rt = app().headless_runtime((390., 840.), rune::Env::default());
    let _view = tools(&rt.state);
    for reason in 1..=3 {
        let stopped = report(4, 2, 55, reason, 1).unwrap();
        assert!(
            stopped.contains("STOPPED")
                && stopped.contains("edited plan")
                && stopped.contains("Step 3 may have run")
        );
    }
    assert!(report(3, 3, 8, 2, 0).is_none());
    assert!(report(3, 1, 8, 4, 0).is_none());
    assert!(report(3, 1, 8, 1, 2).unwrap().contains("manual plan"));
    assert!(report(3, 1, 8, 1, 3).is_none());
    assert!(
        diagnostics(3, 2, 2, 2500, 2700)
            .unwrap()
            .contains("Control not found")
    );
    assert!(diagnostics(0, 0, 0, 0, 5).unwrap().is_empty());
    assert!(
        diagnostics(9, 1, 1, 5, 5)
            .unwrap()
            .contains("No action sent")
    );
    assert!(diagnostics(10, 1, 1, 5, 5).unwrap().contains("replaced"));
    assert!(diagnostics(11, 1, 1, 5, 5).is_none());
    assert!(diagnostics(0, 2, 3, 5, 5).is_none());
    assert!(diagnostics(0, 1, 1, 6, 5).is_none());
    assert!(GUIDE.contains("mygent-android"));
    let mut c = Chat::default();
    c.authors.push("Local".into());
    for bad in [
        "showOnScreen x\nvisible x",
        "showOnScreen x\nstable y",
        "expand x\nexpanded y",
        "collapse x\nexpanded x",
        "collapse x\nvisible x",
        "tap x\nexpand x\nexpanded x",
        "expand x\ncollapse x\ncollapsed x",
        "scrollTo grid 0 1\nvisible grid",
        "scrollTo grid 0 1\nenabled item",
        "scrollTo grid 1\nvisible item",
        "scrollTo grid 0 01\nready item",
        "scrollTo grid 0 -1\nvisible item",
        "scrollTo grid 0 2147483648\nvisible item",
        "tap a\nscrollTo grid 0 1\nready item",
        "empty field\nfillSample other\nmatchesSample other",
        "empty field\nfillSample field\nvisible field",
        "visible field\nmatchesSample field",
        "focus x\nfocused y",
        "setProgress x 8\nprogress x 9",
        "setProgress x 8\nprogress y 8",
        "visible x\nprogress x 16777217",
        "visible x\nprogress x -2147483648",
        "visible x\nprogress x 08",
        "visible x\nprogress x +1",
        "check x\nchecked y",
        "check x\nunchecked x",
        "uncheck x\nchecked x",
        "blur x\nfocused x",
        "select x\nvisible x",
        "deselect x\nunselected y",
        "tap a",
        "tap a\ntap b\nvisible b",
        "gone x\nvisible a",
        "text password\nchecked ok",
        "tap ok\nvisible 2bad",
        "tap a\nvisible a\n```\n```mygent-android\ntap a\nvisible a",
    ] {
        c.messages = vec![Message {
            role: "assistant".into(),
            content: format!("```mygent-android\n{bad}\n```"),
        }];
        assert!(proposal(&c).is_none());
    }
    let script = "showOnScreen panel\nstable panel\nexpand panel\nexpanded panel\ncollapse panel\ncollapsed panel\nscrollTo grid 20 1\nstable item\nstable slider\nsetProgress slider -20\nprogress slider -20\ncheck flag\nchecked flag\nuncheck flag\nunchecked flag\nselect tab\nselected tab\ndeselect tab\nunselected tab\nfocus field\nfocused field\neditable field\nempty field\nfillSample field\nmatchesSample field\nblur field\nunfocused field\nscrollDown list\r\nready login\r\ntap login\r\ngone login";
    c.messages[0].content = format!("Review\r\n```mygent-android\r\n{script}\r\n```");
    for source in ["Imported", "Synced", ""] {
        c.authors[0] = source.into();
        assert!(proposal(&c).is_none());
    }
    c.authors[0] = "Local".into();
    assert_eq!(proposal(&c), Some(script));
    c.pending = true;
    assert!(proposal(&c).is_none());
    c.pending = false;
    c.messages[0].role = "user".into();
    assert!(proposal(&c).is_none());
    let slot = Mutex::new(Some(Draft {
        ticket: 1,
        time: Instant::now(),
        text: script.to_owned(),
    }));
    assert!(take(&slot, 2).is_none());
    assert_eq!(take(&slot, 1).as_deref(), Some(script));
    assert!(take(&slot, 1).is_none());
    *slot.lock().unwrap() = Some(Draft {
        ticket: 3,
        time: Instant::now() - Duration::from_secs(31),
        text: script.to_owned(),
    });
    assert!(take(&slot, 3).is_none());
}
