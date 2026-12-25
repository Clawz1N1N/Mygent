//! Open native review only. Chat output cannot choose the target or start a test.
use super::*;

pub(super) const GUIDE: &str = "\nOn iOS, when asked to prepare a UI test with known accessibility IDs, propose one fenced mygent-wda block, at least two lines, under 16 KiB. Each line is operation then space then one ID (1–128 ASCII letters, digits, dot, underscore or hyphen). Operations: unique, visible, enabled, disabled, selected, unselected, absent, hidden, gone, ready. Hidden requires a single non-displayed match. Gone permits either hidden or absent. Use ready immediately before a gesture on the same ID to wait up to six seconds for a visible, enabled target with stable bounds. Gestures tap, doubleTap, twoFingerTap, longPress (fixed 0.8 second hold), swipeUp, swipeDown, swipeLeft or swipeRight must each be immediately followed by an assertion. Use doubleTap as one native gesture. Never emulate it with repeated taps. For known selectable controls only, use select then selected, or deselect then unselected on the same ID. This avoids a redundant tap. A native iOS switch is distinct from selection. Read with on or off. To change it, pair turnOn with on or turnOff with off on the same ID. All state changes must verify the same control. Inspect any replacement before retrying. Ask for missing IDs. Never include credentials. The user chooses the installed app or linked LiveContainer guest, reviews and starts it locally. For a linked guest, the user can load the last passing sequence in memory for the same data folder, host and marker. Loading only edits the draft and requires fresh review. You cannot read the saved sequence. Only user-approved run summaries return as editable drafts. The longest measured step excludes interrupted steps that have no result. Match step numbers to the proposal only for an unchanged plan. A failed step stops the batch. An interruption can leave a gesture applied without confirmation. Inspect state before suggesting a retry. Never infer a pass or replay an uncertain action.";

fn proposal(chat: &Chat) -> Option<&str> {
    let msg = chat.local_tool_reply()?;
    let mut blocks = msg.content.match_indices("```mygent-wda");
    let (pos, tag) = blocks.next()?;
    if blocks.next().is_some() || (pos != 0 && !msg.content[..pos].ends_with('\n')) {
        return None;
    }
    let rest = &msg.content[pos + tag.len()..];
    let body = rest.strip_prefix('\r').unwrap_or(rest).strip_prefix('\n')?;
    let (plan, tail) = body.split_once("\n```")?;
    if !tail.lines().next().unwrap_or("").trim().is_empty() || plan.len() > 16384 {
        return None;
    }
    let mut need_check = false;
    let mut count = 0;
    let mut expected = None;
    for line in plan.lines() {
        let mut words = line.split_ascii_whitespace();
        let (op, id) = (words.next()?, words.next()?);
        if words.next().is_some()
            || id.len() > 128
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
        {
            return None;
        }
        if let Some(pair) = expected.take()
            && pair != (op, id)
        {
            return None;
        }
        need_check = match op {
            "select" | "deselect" | "turnOn" | "turnOff" if !need_check => {
                let state = match op {
                    "select" => "selected",
                    "deselect" => "unselected",
                    "turnOn" => "on",
                    _ => "off",
                };
                expected = Some((state, id));
                true
            }
            "unique" | "visible" | "enabled" | "disabled" | "selected" | "unselected" | "ready"
            | "absent" | "hidden" | "gone" | "on" | "off" => false,
            "tap" | "doubleTap" | "twoFingerTap" | "longPress" | "swipeUp" | "swipeDown"
            | "swipeLeft" | "swipeRight"
                if !need_check =>
            {
                true
            }
            _ => return None,
        };
        count += 1;
    }
    (count >= 2 && !need_check).then_some(plan)
}

#[cfg(test)]
use super::review_result::append;
use super::review_result::{deliver, register};
fn summary(
    total: u32,
    done: u32,
    outcome: u32,
    elapsed: u64,
    guest: u32,
    changed: u32,
) -> Option<String> {
    if total < 2
        || (done == 0 && outcome != 2)
        || done > total
        || outcome > 2
        || guest > 1
        || changed > 1
        || outcome == 0 && done != total
        || outcome == 2 && (done >= total || done == 0 && elapsed != 0)
    {
        return None;
    }
    let target = if guest == 1 {
        "LiveContainer guest"
    } else {
        "installed app"
    };
    let plan = if changed == 1 {
        "manual or edited plan"
    } else {
        "unchanged chat plan"
    };
    let result = if outcome == 2 {
        format!(
            "INTERRUPTED after {done}/{total} confirmed steps. Step {} is unconfirmed and may have run. Inspect the app before retrying.",
            done + 1
        )
    } else if outcome == 0 {
        format!("PASS · all {total} steps")
    } else {
        format!(
            "FAIL at step {done}/{total} · {} passed · {} not run",
            done - 1,
            total - done
        )
    };
    Some(format!(
        "iOS WDA · {target} · {plan}\n{result} · {elapsed} ms summed step time"
    ))
}

#[unsafe(no_mangle)]
pub extern "C" fn mygent_wda_result_v2(
    id: u64,
    total: u32,
    done: u32,
    outcome: u32,
    elapsed: u64,
    guest: u32,
    changed: u32,
    slowest: u32,
    peak: u32,
) -> i32 {
    let Some(report) = summary(total, done, outcome, elapsed, guest, changed) else {
        return 0;
    };
    let Some(timing) = step_time(done, slowest, peak, elapsed) else {
        return 0;
    };
    deliver(id, report + &timing)
}

fn step_time(done: u32, slowest: u32, peak: u32, elapsed: u64) -> Option<String> {
    if elapsed > u64::from(peak) * u64::from(done) {
        return None;
    }
    super::review_result::timing(done, slowest, peak.into(), elapsed)
}

#[test]
fn measured_timings_include_failed_but_not_unconfirmed_steps() {
    assert_eq!(step_time(0, 0, 0, 0).as_deref(), Some(""));
    assert!(step_time(2, 2, 19, 22).unwrap().contains("2 (19 ms)"));
    assert!(step_time(2, 1, 0, 0).is_some());
    assert!(step_time(2, 3, 19, 22).is_none());
    assert!(step_time(2, 1, 19, 39).is_none());
    assert!(step_time(2, 0, 0, 0).is_none());
    assert!(step_time(1, 1, 12, 11).is_none());
}

#[cfg(target_os = "ios")]
pub(super) fn tools(s: &State) -> El {
    unsafe extern "C" {
        fn mygent_review_device(id: u64, library: i32, bytes: *const u8, len: usize);
    }
    buttons(s, |id, library, plan| {
        // The host copies these bytes synchronously, before dispatch to UIKit.
        unsafe { mygent_review_device(id, i32::from(library), plan.as_ptr(), plan.len()) }
    })
}
fn buttons(s: &State, open: fn(u64, bool, &str)) -> El {
    let suggested = proposal(&s.chats[s.active]).is_some();
    let mut out = col().gap(4.);
    for (key, label, library) in [
        ("ios-tests", "Device tests", false),
        ("ios-library", "IPA & LiveContainer", true),
    ] {
        let name = if suggested {
            format!("{label} · Review plan")
        } else {
            label.to_owned()
        };
        out = out.child(button(key, &name, false, s.dark, move |s| {
            let id = register(s);
            let plan = proposal(&s.chats[s.active]).unwrap_or("");
            open(id, library, plan);
        }));
    }
    out
}

#[test]
fn interrupted_steps_are_not_failures_or_safe_retries() {
    for done in 0..3 {
        let report = summary(3, done, 2, u64::from(done) * 20, 1, 0).unwrap();
        assert!(report.contains(&format!("Step {} is unconfirmed", done + 1)));
        assert!(!report.contains("PASS") && !report.contains("FAIL"));
    }
    assert!(summary(3, 3, 2, 50, 1, 0).is_none());
    assert!(summary(3, 0, 2, 5, 1, 0).is_none());
    assert!(summary(3, 0, 1, 0, 1, 0).is_none());
    assert!(summary(3, 1, 3, 0, 1, 0).is_none());
}

#[test]
fn reports_preserve_draft_and_never_submit() {
    let mut rt = app().headless_runtime((390., 840.), rune::Env::default());
    let s = &mut rt.state;
    let token = register(s);
    assert_eq!(mygent_wda_result_v2(token + 1, 2, 2, 0, 90, 1, 0, 1, 45), 0);
    assert_eq!(mygent_wda_result_v2(token, 4, 3, 0, 90, 1, 0, 1, 45), 0);
    assert!(summary(3, 5, 1, 15, 0, 1).is_none());
    s.edit = TextEdit::new("prior draft");
    append(s, token, summary(4, 3, 1, 90, 1, 0).unwrap());
    assert!(
        s.edit
            .text
            .starts_with("prior draft\n\niOS WDA · LiveContainer")
    );
    assert!(s.edit.text.contains("step 3/4 · 2 passed · 1 not run"));
    s.chats.insert(0, Chat::default());
    s.edit = TextEdit::new("another draft");
    append(s, token, summary(3, 3, 0, 24, 0, 1).unwrap());
    assert_eq!(s.edit.text, "another draft");
    assert!(s.chats[1].draft.contains("manual or edited plan"));
    assert!(s.chats.iter().all(|c| c.messages.is_empty() && !c.pending));
    s.chats.remove(1);
    append(s, token, "discard".into());
    assert_eq!(s.edit.text, "another draft");
}
#[test]
fn only_offer_a_single_reviewable_sequence_from_the_latest_answer() {
    assert!(GUIDE.contains("mygent-wda"));
    assert!(GUIDE.contains("requires fresh review"));
    let rt = app().headless_runtime((390., 840.), rune::Env::default());
    let _controls = buttons(&rt.state, |_, _, _| panic!("render must not launch a test"));
    let mut c = Chat::default();
    c.authors.push("Local".into());
    let plan = "doubleTap Photo\nvisible Zoom\ntwoFingerTap Photo\nvisible Gallery\nlongPress Photo\nvisible Menu\nturnOn Flag\non Flag\nturnOff Flag\noff Flag\nselect Tab\nselected Tab\ndeselect Tab\nunselected Tab\nready Feed\nswipeLeft Feed\nvisible Details\ntap Back\nunselected Details\nhidden Overlay\ngone Spinner\nunique Feed";
    for bad in [
        "tap x",
        "doubleTap x\ntap x\nvisible x",
        "longPress x 4\nvisible y",
        "visible x\ntwoFingerTap x",
        "turnOn Flag\nselected Flag",
        "turnOff Flag\noff Other",
        "turnOff Flag\non Flag",
        "select Tab\nselected Other",
        "deselect Tab\nselected Tab",
        "select Tab\nvisible Tab",
        "tap a\ntap a\nvisible a",
        "unique y\ntext password",
        "visible ok\ntap x",
        "disabled ..\\foo\nvisible a",
        "visible a\nabsent b\n```\n```mygent-wda\nvisible c\nvisible d",
    ] {
        c.messages = vec![Message {
            role: "assistant".into(),
            content: format!("```mygent-wda\n{bad}\n```"),
        }];
        assert!(proposal(&c).is_none());
    }
    c.messages[0].content = format!("Review\n```mygent-wda\n{plan}\n```\nDone");
    for source in ["Imported", "Synced", ""] {
        c.authors[0] = source.into();
        assert!(proposal(&c).is_none());
    }
    c.authors[0] = "Local".into();
    assert_eq!(proposal(&c), Some(plan));
    c.pending = true;
    assert!(proposal(&c).is_none());
    c.pending = false;
    c.messages[0].role = "user".into();
    assert!(proposal(&c).is_none());
}
