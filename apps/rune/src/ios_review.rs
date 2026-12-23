//! Open native review only. Chat output cannot choose the target or start a test.
use super::*;

pub(super) const GUIDE: &str = "\nOn iOS, when asked to prepare a UI test with known accessibility IDs, propose one fenced mygent-wda block, at least two lines, under 16 KiB. Each line is operation then space then one ID (1–128 ASCII letters, digits, dot, underscore or hyphen). Operations: unique, visible, enabled, disabled, selected, absent; tap, swipeUp, swipeDown, swipeLeft or swipeRight must each be immediately followed by an assertion. Ask for missing IDs. Never include credentials. The user chooses the installed app or linked LiveContainer guest, reviews and starts it locally. No test result is implicit.";

fn proposal(chat: &Chat) -> Option<&str> {
    let msg = chat.messages.last()?;
    if chat.pending || msg.role != "assistant" {
        return None;
    }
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
        need_check = match op {
            "unique" | "visible" | "enabled" | "disabled" | "selected" | "absent" => false,
            "tap" | "swipeUp" | "swipeDown" | "swipeLeft" | "swipeRight" if !need_check => true,
            _ => return None,
        };
        count += 1;
    }
    (count >= 2 && !need_check).then_some(plan)
}

#[cfg(target_os = "ios")]
pub(super) fn tools(s: &State) -> El {
    unsafe extern "C" {
        fn mygent_review_device(library: i32, bytes: *const u8, len: usize);
    }
    buttons(s, |library, plan| {
        // The host copies these bytes synchronously, before dispatch to UIKit.
        unsafe { mygent_review_device(i32::from(library), plan.as_ptr(), plan.len()) }
    })
}
fn buttons(s: &State, open: fn(bool, &str)) -> El {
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
            let plan = proposal(&s.chats[s.active]).unwrap_or("");
            open(library, plan);
        }));
    }
    out
}

#[test]
fn only_offer_a_single_reviewable_sequence_from_the_latest_answer() {
    assert!(GUIDE.contains("mygent-wda"));
    let rt = app().headless_runtime((390., 840.), rune::Env::default());
    let _controls = buttons(&rt.state, |_, _| panic!("render must not launch a test"));
    let mut c = Chat::default();
    let plan = "swipeLeft Feed\nvisible Details\ntap Back\nunique Feed";
    for bad in [
        "tap x",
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
    assert_eq!(proposal(&c), Some(plan));
    c.pending = true;
    assert!(proposal(&c).is_none());
    c.pending = false;
    c.messages[0].role = "user".into();
    assert!(proposal(&c).is_none());
}
