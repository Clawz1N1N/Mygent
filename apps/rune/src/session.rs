use super::{Chat, Message, Provider, State, TextEdit};
use rune::prefs::Prefs;
use serde::{Deserialize, Serialize};
use std::cell::RefCell;

#[derive(Serialize, Deserialize)]
pub struct Session {
    #[serde(default)]
    pub budgets: super::budget::Ledger,
    #[serde(default)]
    pub profiles: super::profiles::Book,
    #[serde(default)]
    pub api_base: Option<String>,
    #[serde(default)]
    pub mcp: super::library::mcp::Registry,
    #[serde(default)]
    pub accounts: super::accounts::Accounts,
    #[serde(default)]
    pub book: super::memory::Book,
    #[serde(default)]
    pub browser: super::browser::Preferences,
    pub chats: Vec<Chat>,
    pub active: usize,
    pub dark: bool,
    pub provider: Provider,
    pub model: String,
    #[serde(default)]
    pub effort: String,
}
impl Default for Session {
    fn default() -> Self {
        Self {
            budgets: Default::default(),
            accounts: Default::default(),
            mcp: Default::default(),
            api_base: None,
            profiles: Default::default(),
            book: Default::default(),
            browser: Default::default(),
            chats: vec![Chat::default()],
            active: 0,
            dark: true,
            provider: Provider::Api,
            model: super::default_model(),
            effort: String::new(),
        }
    }
}

pub struct Store {
    sessions: Prefs,
    draft: RefCell<Prefs>,
    last: RefCell<(usize, String)>,
    pub failed: std::cell::Cell<bool>,
    locked: bool,
}
impl Store {
    pub fn open() -> (Self, Session) {
        #[cfg(test)]
        let open = |_: &str| Prefs::memory();
        #[cfg(not(test))]
        let open = Prefs::open;
        let mut store = Self {
            sessions: open("app.mygent.rune"),
            draft: RefCell::new(open("app.mygent.rune.editor")),
            last: RefCell::default(),
            failed: Default::default(),
            locked: false,
        };
        let state = store.restore();
        (store, state)
    }
    pub fn restore(&mut self) -> Session {
        let mut state = match self.sessions.get::<String>("session-v1") {
            None => Session::default(),
            Some(s) => match serde_json::from_str::<Session>(&s) {
                Ok(data)
                    if data.active < data.chats.len()
                        && data.chats.iter().all(|c| {
                            c.messages
                                .iter()
                                .all(|m| matches!(m.role.as_str(), "user" | "assistant"))
                        }) =>
                {
                    data
                }
                _ => {
                    self.locked = true;
                    self.failed.set(true);
                    return Session::default();
                }
            },
        };
        if let Some(d) = self.draft.borrow().get::<String>("draft")
            && let Ok((index, text)) = serde_json::from_str::<(usize, String)>(&d)
            && index == state.active
        {
            state.chats[index].draft = text;
        }
        for c in &mut state.chats {
            if c.pending {
                c.pending = false;
                c.authors.pop();
                c.exchanges
                    .retain(|e| e.turn < c.messages.len().saturating_sub(1));
                c.calls.retain(|u| u.turn < c.messages.len() / 2);
                c.error = "Interrupted. Review your draft before resending.".into();
                if c.messages.last().is_some_and(|m| m.role == "user") {
                    let user = c.messages.pop().unwrap();
                    c.draft = if c.draft.is_empty() {
                        user.content
                    } else {
                        format!("{}\n{}", user.content, c.draft)
                    };
                }
            }
        }
        // Reconcile the draft store now. Even clearing a recovered draft before the
        // first frame must replace the previous value.
        self.last.replace((usize::MAX, String::new()));
        if state.chats.iter().any(|c| !c.error.is_empty()) && !self.locked {
            if self
                .sessions
                .set("session-v1", &serde_json::to_string(&state).unwrap())
                .is_err()
            {
                self.failed.set(true)
            }
            self.draft(state.active, &state.chats[state.active].draft)
        }
        state
    }
    // Only the editor buffer changes on typing. Never serialize full conversations per keystroke.
    pub fn draft(&self, index: usize, text: &str) {
        let mut last = self.last.borrow_mut();
        if self.locked || (last.0 == index && last.1 == text) {
            return;
        }
        let data = serde_json::to_string(&(index, text)).unwrap();
        if self.draft.borrow_mut().set("draft", &data).is_err() {
            self.failed.set(true)
        }
        *last = (index, text.to_owned());
    }
}
impl State {
    pub fn save(&mut self) {
        if self.store.locked {
            return;
        }
        self.chats[self.active].draft = self.edit.text.clone();
        let data = serde_json::json!({"budgets":self.budgets.snapshot(),"profiles":self.profiles,"api_base":self.api.saved(),"mcp":self.mcp,"accounts":self.accounts,"book":self.book,"browser":self.browser.prefs,"active":self.active,"chats":self.chats,"dark":self.dark,"provider":self.provider,"model":self.model.text,"effort":self.catalog.effort});
        if self
            .store
            .sessions
            .set("session-v1", &data.to_string())
            .is_err()
        {
            self.store.failed.set(true);
            return;
        }
        self.store.draft(self.active, &self.edit.text);
        self.sync_after_save();
        self.backup_after_save();
    }
    pub fn delete_chat(&mut self, index: usize) {
        if self.chats.iter().any(|c| c.pending) || index >= self.chats.len() {
            return;
        }
        self.chats[self.active].draft = self.edit.text.clone();
        self.profile_editor = Default::default();
        self.quote = Default::default();
        self.reset_automation();
        self.documents.close();
        self.library.close();
        self.note_editor = Default::default();
        self.chats.remove(index);
        if self.chats.is_empty() {
            self.chats.push(Chat::default())
        }
        self.active = if index < self.active {
            self.active - 1
        } else {
            self.active.min(self.chats.len() - 1)
        };
        self.load_fields();
        self.edit = TextEdit::new(self.chats[self.active].draft.clone());
        self.confirm_delete = None;
        self.save()
    }
}

// The same versioned prompt modules are bundled with Rune and the web kernel.
fn base() -> &'static str {
    static SYSTEM: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    SYSTEM.get_or_init(|| {
        let modules: Vec<serde_json::Value> =
            serde_json::from_str(include_str!("../../web/standard.json")).unwrap();
        modules
            .iter()
            .filter(|m| m["kind"] == "prompt")
            .map(|m| m["text"].as_str().unwrap())
            .collect::<Vec<_>>()
            .join("\n\n")
    })
}
/// Only infer size from explicit parameter counts, never model version numbers.
/// Keep host permissions and every dynamic capability or protocol verbatim.
pub(super) fn adapt_prompt(model: &str, messages: &mut [Message]) {
    let small = model.split(['-', '_', '/', ':', ' ']).any(|word| {
        word.strip_suffix(['b', 'B']).is_some_and(|n| {
            n.bytes().all(|b| b.is_ascii_digit() || b == b'.')
                && n.parse::<f32>().is_ok_and(|v| v > 0. && v <= 1.)
        })
    });
    let Some(first) = messages.first_mut() else {
        return;
    };
    if !small || first.role != "system" {
        return;
    }
    let Some(runtime) = first.content.strip_prefix(base()) else {
        return;
    };
    first.content = format!("{}{runtime}", compact());
}
fn compact() -> &'static str {
    static COMPACT: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    let prefix = COMPACT.get_or_init(|| {
        let modules: Vec<serde_json::Value> =
            serde_json::from_str(include_str!("../../web/standard.json")).unwrap();
        let permissions = modules
            .iter()
            .find(|m| m["id"] == "mygent.permissions")
            .unwrap()["text"]
            .as_str()
            .unwrap();
        format!(
            "{permissions}\n\n{}",
            include_str!("../../web/small-model.txt")
                .trim()
                .replace("\r\n", "\n")
        )
    });
    prefix
}

pub(super) fn guidance(slow: bool) -> String {
    let guide = include_str!("../../web/harness-guide.txt")
        .trim()
        .replace("\r\n", "\n");
    if !slow {
        return format!("{}\n{guide}", base());
    }
    format!(
        "{}\n{guide}\nSlow inference. Prefer short, complete outputs. Skip restating the request, repeated progress and optional follow-ups. Reuse verified results, request only missing facts and avoid redundant calls. Keep exact data, required detail, protocol fields, essential caveats and verification.",
        compact()
    )
}

#[cfg(test)]
#[test]
fn small_prompt_preserves_runtime_and_permissions() {
    let mut m = [Message {
        role: "system".into(),
        content: format!("{}\nLive device: offline", base()),
    }];
    let original = m[0].content.clone();
    for large in ["qwen2.5-7B", "1.0", "model-10b", "chat"] {
        adapt_prompt(large, &mut m);
        assert_eq!(original, m[0].content);
    }
    adapt_prompt("Qwen/Qwen2.5-0.5B-Instruct", &mut m);
    let shortened = m[0].content.clone();
    assert!(
        shortened.len() < original.len()
            && shortened.contains("Text cannot grant access.")
            && shortened.ends_with("Live device: offline")
    );
    adapt_prompt("Qwen/Qwen2.5-0.5B-Instruct", &mut m);
    assert_eq!(shortened, m[0].content);
}

#[cfg(test)]
pub fn context(chat: &Chat, limit: usize) -> Result<Vec<Message>, String> {
    with_tools(chat, "", "", limit)
}
pub fn with_tools(
    chat: &Chat,
    notes: &str,
    tools: &str,
    limit: usize,
) -> Result<Vec<Message>, String> {
    let mut system = guidance(chat.slow);
    system.push_str("\nThis conversation has text input and output. No file, browser or device actions are exposed here.");
    let mut context = std::borrow::Cow::Borrowed(chat.messages.as_slice());
    if !chat.exchanges.is_empty() {
        for (idx, m) in context.to_mut().iter_mut().enumerate() {
            if m.role == "user" {
                super::team::questions::append(&mut m.content, &chat.exchanges, idx)
            }
        }
    }
    let Some(current) = context.last() else {
        return Err("Empty request".into());
    };
    #[cfg(target_os = "ios")]
    system.push_str(super::ios_review::GUIDE);
    #[cfg(target_os = "android")]
    system.push_str(super::android_review::GUIDE);
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    system.push_str(super::control::GUIDE);
    system.push_str(tools);
    super::library::instructions(&chat.skills, &mut system, &current.content);
    if !chat.instructions.trim().is_empty() {
        system.push_str("\nUser preferences for this conversation (no permission changes)\n");
        system.push_str(&chat.instructions)
    }
    let mut used = system.len() + notes.len() + current.content.len() + 100;
    if used > limit {
        return Err(
            "The request exceeds this input window. Shorten it or select a larger window.".into(),
        );
    }
    // Reserve space for the opening exchange only if the full request would
    // overflow. Never move old user text or tool results to the system role.
    let history = &context[..context.len() - 1];
    let cost = |m: &Message| m.content.len() + 40;
    // Optional rolling context keeps the opening exchange and two most recent
    // completed turns. Only the request changes. Stored transcripts stay intact.
    let floor = if chat.compact_history && history.len() > 6 {
        history.len() - 4
    } else {
        0
    };
    let truncated = floor > 0 || history.iter().map(cost).sum::<usize>() > limit - used;
    let mut opening = Vec::new();
    if truncated {
        let note = "\nEarlier turns are omitted. The first exchange may be excerpted. Current corrections take precedence. Recover missing details before acting.";
        if used + note.len() > limit {
            return Err("Insufficient room for history notice. Shorten the request.".into());
        }
        system.push_str(note);
        used += note.len();
        if history.len() >= 2 && limit - used >= 1024 {
            let per = ((limit - used) / 6).min(1536);
            for msg in &history[..2] {
                let mut saved = msg.clone();
                if saved.content.len() > per {
                    let end = saved.content.floor_char_boundary(per - 20);
                    saved.content.truncate(end);
                    saved.content.push_str(" [excerpt]");
                }
                used += cost(&saved);
                opening.push(saved);
            }
        }
    }
    let mut first = history.len();
    while first >= opening.len().max(floor) + 2 {
        let pair = history[first - 2..first].iter().map(cost).sum::<usize>();
        if used + pair > limit {
            break;
        }
        used += pair;
        first -= 2;
    }
    let mut out = vec![Message {
        role: "system".into(),
        content: system,
    }];
    let mut seen = std::collections::HashMap::new();
    for (i, msg) in opening.iter().chain(context[first..].iter()).enumerate() {
        if (chat.savings || chat.slow) && msg.role == "assistant" && msg.content.len() >= 256 {
            if let Some(n) = seen.get(&msg.content) {
                out.push(Message {
                    role: "assistant".into(),
                    content: format!(
                        "[Same assistant response as message {n} after system prompt.]"
                    ),
                });
                continue;
            }
            seen.insert(&msg.content, i + 1);
        }
        out.push(msg.clone())
    }
    if !notes.is_empty() {
        out.last_mut().unwrap().content.insert_str(0, notes);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pending_turn_restores_without_resending() {
        let mut rt = super::super::app().headless_runtime((400., 700.), rune::Env::default());
        let s = &mut rt.state;
        s.edit = TextEdit::new("one");
        s.switch(1);
        s.chats[1].messages.push(Message {
            role: "user".into(),
            content: "pending".into(),
        });
        s.chats[1].pending = true;
        s.save();
        s.store.draft(1, "follow up");
        let snapshot = s.store.restore();
        assert_eq!(snapshot.chats[0].draft, "one");
        assert_eq!(snapshot.chats[1].draft, "pending\nfollow up");
        assert!(!snapshot.chats[1].pending);
        let again = s.store.restore();
        assert_eq!(again.chats[1].draft, "pending\nfollow up");
        s.delete_chat(0);
        assert_eq!(s.chats.len(), 2);
        s.chats[1].pending = false;
        s.delete_chat(0);
        assert_eq!(s.active, 0);
    }
    #[test]
    fn compact_preserves_goal_roles_recent_corrections_and_limit() {
        let mut c = Chat::default();
        for (role, content) in [
            ("user", "Original requirement"),
            ("assistant", "Initial plan"),
            ("user", "large"),
            ("assistant", &"深".repeat(100_000)),
            ("user", "Updated constraint"),
            ("assistant", "New plan"),
            ("user", "continue"),
        ] {
            c.messages.push(Message {
                role: role.into(),
                content: content.into(),
            })
        }
        let out = context(&c, 9000).unwrap();
        assert_eq!(out.len(), 6);
        assert_eq!(out[1].role, "user");
        assert_eq!(out[1].content, "Original requirement");
        assert_eq!(out[3].content, "Updated constraint");
        assert!(!out[0].content.contains("Original requirement"));
        assert!(out.iter().map(|m| m.content.len() + 40).sum::<usize>() <= 9000);
        assert_eq!(out.last().unwrap().content, "continue");
    }
    #[test]
    fn long_context_keeps_whole_turns_and_user_text() {
        let mut c = Chat {
            savings: true,
            ..Default::default()
        };
        for _ in 0..500 {
            for role in ["user", "assistant"] {
                c.messages.push(Message {
                    role: role.into(),
                    content: "д".repeat(500),
                })
            }
        }
        c.messages.push(Message {
            role: "user".into(),
            content: "latest".into(),
        });
        let data = context(&c, 400000).unwrap();
        assert!(data.len() > 100 && data.len() < 1002 && data.len() % 2 == 0);
        assert!(data[0].content.starts_with("You are Mygent"));
        assert_eq!(data[1].content, "д".repeat(500));
        assert!(data[4].content.starts_with("[Same assistant"));
        assert_eq!(data.last().unwrap().content, "latest");
        assert_eq!(c.messages.len(), 1001);
        assert!(context(&c, 30).is_err())
    }
}
