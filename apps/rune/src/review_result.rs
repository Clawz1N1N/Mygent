use super::*;
// The numeric callback has no channel for screen text, credentials, IDs or screenshots.
// An active review is scoped to one originating chat even if chat indices change.
static REVIEW: std::sync::Mutex<Option<(u64, AppHandle<State>)>> = std::sync::Mutex::new(None);

// Android reports wall time, iOS reports the sum of measured steps.
// On both platforms a zero duration is a real observation.
pub(super) fn timing(measured: u32, slowest: u32, peak: u64, elapsed: u64) -> Option<String> {
    if measured == 0 {
        return (slowest == 0 && peak == 0).then(String::new);
    }
    if slowest == 0 || slowest > measured || peak > elapsed {
        return None;
    }
    Some(format!("\nLongest measured step: {slowest} ({peak} ms)"))
}

pub(super) fn register(s: &mut State) -> u64 {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    s.chats[s.active].review_token = id;
    *REVIEW.lock().unwrap() = Some((id, s.handle.clone()));
    id
}

pub(super) fn append(s: &mut State, id: u64, report: String) {
    let Some(i) = s.chats.iter().position(|c| c.review_token == id && id != 0) else {
        return;
    };
    let mut draft = if i == s.active {
        s.edit.text.clone()
    } else {
        s.chats[i].draft.clone()
    };
    if !draft.is_empty() {
        draft.push_str("\n\n")
    }
    draft.push_str(&report);
    if i == s.active {
        s.edit = TextEdit::new(draft.clone());
        s.history = false;
    }
    s.chats[i].draft = draft;
    s.save();
}

pub(super) fn deliver(id: u64, report: String) -> i32 {
    let Ok(lock) = REVIEW.lock() else { return 0 };
    let Some((token, handle)) = lock.as_ref() else {
        return 0;
    };
    if *token != id {
        return 0;
    }
    let handle = handle.clone();
    drop(lock);
    handle.update(move |s, _| append(s, id, report));
    1
}
