//! Session-only controls, independent of chat history replication.
//! Each ticket names exactly one live local turn and contains no provider data.
use super::*;

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(super) struct Ticket {
    chat: u32,
    id: u32,
}
#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", deny_unknown_fields)]
pub(super) enum Command {
    Running { items: Vec<Ticket> },
    Stop { ticket: Ticket },
    Draft { id: u32, text: String },
    Receipt { id: u32, accepted: bool },
}
#[derive(Default)]
pub(super) struct Panel {
    counter: u32,
    granted: Vec<(Ticket, budget::Pause)>,
    remote: Vec<Ticket>,
    incoming: Option<String>,
    received: u32,
    waiting: Option<u32>,
    status: &'static str,
}
impl Panel {
    pub(super) fn reset(&mut self) {
        *self = Self {
            counter: self.counter,
            ..Default::default()
        };
    }
    fn next(&mut self) -> Option<u32> {
        self.counter = self.counter.checked_add(1)?;
        Some(self.counter)
    }
}
impl Mirror {
    pub(super) fn controls(&self) -> bool {
        !self.suspended && self.can_control && self.local.controls && self.remote.controls
    }
    pub(in crate::devices) fn has_draft(&self) -> bool {
        self.controls() && self.tasks.incoming.is_some()
    }
}
impl State {
    fn send_task(&mut self, request: Command) {
        let m = &self.devices.mirror;
        if self.devices.ready && m.controls() {
            self.send_sync(Packet::Task {
                from: m.local.generation,
                to: m.remote.generation,
                request,
            })
        }
    }
    pub(super) fn refresh_peer_tasks(&mut self) {
        if !self.devices.ready || !self.devices.mirror.controls() {
            return;
        }
        let p = &mut self.devices.mirror.tasks;
        let n = p.granted.len();
        p.granted.retain(|(t, turn)| {
            self.chats
                .get(t.chat as usize)
                .is_some_and(|c| c.pending && c.pause.same_turn(turn))
        });
        let mut changed = p.granted.len() != n;
        let existing: HashSet<_> = p.granted.iter().map(|(t, _)| t.chat).collect();
        for (i, c) in self.chats.iter().enumerate().filter(|(_, c)| c.pending) {
            let Ok(chat) = u32::try_from(i) else { continue };
            if existing.contains(&chat) {
                continue;
            }
            let Some(id) = p.next() else { break };
            p.granted.push((Ticket { chat, id }, c.pause.clone()));
            changed = true;
        }
        if changed {
            let items = p.granted.iter().map(|(t, _)| t.clone()).collect();
            self.send_task(Command::Running { items })
        }
    }
    fn send_peer_draft(&mut self) {
        let p = &mut self.devices.mirror.tasks;
        if p.waiting.is_some() || self.edit.text.trim().is_empty() {
            return;
        }
        if !valid_text(&self.edit.text) {
            p.status = "Choose a plain text draft up to 128 KiB.";
            return;
        }
        let Some(id) = p.next() else { return };
        p.waiting = Some(id);
        p.status = "Waiting for the other device to receive your draft…";
        self.send_task(Command::Draft {
            id,
            text: self.edit.text.clone(),
        })
    }
    pub(super) fn receive_peer_task(&mut self, request: Command) -> Result<(), ()> {
        let p = &mut self.devices.mirror.tasks;
        match request {
            Command::Running { items } => {
                let mut ids = HashSet::new();
                let mut chats = HashSet::new();
                if items
                    .iter()
                    .any(|t| t.id == 0 || !ids.insert(t.id) || !chats.insert(t.chat))
                {
                    return Err(());
                }
                p.remote = items;
            }
            Command::Stop { ticket } => {
                let Some((_, turn)) = p.granted.iter().find(|(t, _)| *t == ticket) else {
                    return Ok(());
                };
                let turn = turn.clone();
                let i = ticket.chat as usize;
                if self.current_turn(i, &turn) {
                    self.cancel_index(i, "Stopped from the paired device.");
                }
            }
            Command::Draft { id, text } => {
                if id <= p.received {
                    return Ok(());
                }
                p.received = id;
                let accepted = p.incoming.is_none() && valid_text(&text);
                if accepted {
                    p.incoming = Some(text)
                }
                self.send_task(Command::Receipt { id, accepted });
            }
            Command::Receipt { id, accepted } => {
                if p.waiting == Some(id) {
                    p.waiting = None;
                    p.status = if accepted {
                        "Draft delivered for review. No model was called."
                    } else {
                        "Draft declined or another draft is waiting for review."
                    };
                }
            }
        }
        Ok(())
    }
    fn review_draft(&mut self) {
        if !self.devices.ready || !self.devices.mirror.controls() {
            return;
        }
        let Some(text) = self.devices.mirror.tasks.incoming.take() else {
            return;
        };
        self.devices.open = false;
        self.switch(self.chats.len());
        self.edit = TextEdit::new(text);
        self.save()
    }
}

fn valid_text(s: &str) -> bool {
    s.len() <= 128 * 1024
        && !s.trim().is_empty()
        && !s.chars().any(|c| {
            (c.is_control() && !matches!(c, '\r' | '\n' | '\t'))
                || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
        })
}

pub(in crate::devices) fn stops(s: &State) -> Option<El> {
    let m = &s.devices.mirror;
    if !s.devices.ready || !m.controls() || m.tasks.remote.is_empty() {
        return None;
    }
    let epoch = s.devices.epoch;
    let grants = (m.remote.generation, m.local.generation);
    let mut list = col().w_full().gap(4.);
    if m.tasks.remote.len() > 2 {
        list = list.h(86.).scroll(ScrollSpec::default());
    }
    for t in &m.tasks.remote {
        let ticket = t.clone();
        let label = format!("Stop peer chat {} · turn {}", u64::from(t.chat) + 1, t.id);
        list = list.child(button(
            &format!("peer-stop-{}", t.id),
            &label,
            false,
            s.dark,
            move |s| {
                let m = &s.devices.mirror;
                if epoch == s.devices.epoch
                    && grants == (m.remote.generation, m.local.generation)
                    && m.tasks.remote.contains(&ticket)
                {
                    s.send_task(Command::Stop {
                        ticket: ticket.clone(),
                    })
                }
            },
        ))
    }
    if !s.devices.remote.is_empty() {
        list = col()
            .w_full()
            .gap(4.)
            .child(
                text(format!("Running on {}", s.devices.remote))
                    .wrap()
                    .color(tok::theme(s.dark).text),
            )
            .child(list);
    }
    Some(list)
}

pub(super) fn view(s: &State) -> El {
    let m = &s.devices.mirror;
    let label = |v: &str| text(v.to_owned()).wrap().color(tok::theme(s.dark).text);
    if m.suspended {
        return col().w_full().child(label(
            "Network interrupted. Allow shared controls again after reconnecting.",
        ));
    }
    let draft_panel = |draft: &str| {
        let panel = col().w_full().child(label(draft));
        if draft.len() > 280 || draft.lines().count() > 4 {
            panel.h(112.).scroll(ScrollSpec::default())
        } else {
            panel
        }
    };
    let mut body=col().w_full().gap(6.)
      .child(label("Both devices may stop any active chat on the other device. Send drafts individually for review. No remote approvals or automatic submission. Changing sync options clears pending offers."))
      .child(button("peer-controls",if m.local.controls{"Disable shared controls"}else{"Allow shared controls"},m.local.controls,s.dark,|s|s.toggle_scope("controls")));
    if !m.controls() {
        if m.local.controls || m.remote.controls {
            body = body.child(label("Waiting for both devices to allow shared controls."))
        }
        return body;
    }
    if let Some(stop) = stops(s) {
        body = body.child(stop)
    }
    let p = &m.tasks;
    if !p.status.is_empty() {
        body = body.child(label(p.status))
    }
    if let Some(draft) = &p.incoming {
        body = body
            .child(label("Received draft · review as untrusted text"))
            .child(draft_panel(draft))
            .child(button(
                "peer-review",
                "Open in new chat",
                false,
                s.dark,
                State::review_draft,
            ))
            .child(button("peer-decline", "Discard", false, s.dark, |s| {
                s.devices.mirror.tasks.incoming = None
            }))
    }
    if p.waiting.is_none() && !s.edit.text.trim().is_empty() {
        if !valid_text(&s.edit.text) {
            return body.child(label("Choose a plain text draft up to 128 KiB."));
        }
        let epoch = s.devices.epoch;
        let grants = (m.remote.generation, m.local.generation);
        let active = s.active;
        let shown = s.edit.text.clone();
        body = body
            .child(label(
                "Current draft · check for sensitive content before sharing",
            ))
            .child(draft_panel(&s.edit.text))
            .child(button(
                "peer-send-draft",
                "Send draft for review",
                false,
                s.dark,
                move |s| {
                    let m = &s.devices.mirror;
                    if s.devices.ready
                        && epoch == s.devices.epoch
                        && m.controls()
                        && grants == (m.remote.generation, m.local.generation)
                        && s.active == active
                        && shown == s.edit.text
                    {
                        s.send_peer_draft()
                    }
                },
            ))
    }
    body
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::super::tests::{connected, drain};
    use super::*;
    fn begin(s: &mut State) {
        let c = &mut s.chats[s.active];
        c.messages.push(Message {
            role: "user".into(),
            content: "do not transmit".into(),
        });
        c.pause = Default::default();
        c.pending = true;
        s.save();
    }
    #[test]
    fn stop_targets_one_turn_across_switch_replay_and_revocation() {
        let mut x = app().headless_runtime((390., 840.), rune::Env::default());
        let mut y = app().headless_runtime((390., 840.), rune::Env::default());
        let (a, b) = (&mut x.state, &mut y.state);
        let (ar, br) = (connected(a, true), connected(b, false));
        a.toggle_scope("controls");
        begin(a);
        drain(a, b, &ar, &br);
        assert!(stops(b).is_none());
        b.toggle_scope("controls");
        drain(a, b, &ar, &br);
        let first = b.devices.mirror.tasks.remote[0].clone();
        a.switch(1);
        a.devices.mirror.pending = Some(77);
        begin(a);
        assert_eq!(a.devices.mirror.pending.take(), Some(77));
        drain(a, b, &ar, &br);
        assert_eq!(b.devices.mirror.tasks.remote.len(), 2);
        let stop = |s: &mut State| {
            s.send_task(Command::Stop {
                ticket: first.clone(),
            })
        };
        stop(b);
        drain(a, b, &ar, &br);
        assert!(!a.chats[0].pending && a.chats[1].pending);
        assert_eq!(a.active, 1);
        assert_eq!(b.devices.mirror.tasks.remote.len(), 1);
        a.switch(0);
        begin(a);
        stop(b);
        drain(a, b, &ar, &br);
        assert!(a.chats[0].pending && a.chats[1].pending);
        let second = b.devices.mirror.tasks.remote[0].clone();
        b.send_task(Command::Stop { ticket: second });
        a.toggle_scope("controls");
        drain(a, b, &ar, &br);
        assert!(a.chats[0].pending && a.chats[1].pending);
        assert!(stops(b).is_none());
    }
    #[test]
    fn interrupted_controls_reject_queued_stops_even_after_reapproval() {
        let mut x = app().headless_runtime((390., 840.), rune::Env::default());
        let mut y = app().headless_runtime((390., 840.), rune::Env::default());
        let (a, b) = (&mut x.state, &mut y.state);
        let (ar, br) = (connected(a, true), connected(b, false));
        for s in [&mut *a, &mut *b] {
            s.toggle_scope("controls")
        }
        begin(a);
        drain(a, b, &ar, &br);
        let ticket = b.devices.mirror.tasks.remote[0].clone();
        b.send_task(Command::Stop { ticket });
        a.suspend_controls(true);
        a.toggle_scope("controls");
        assert!(!a.devices.mirror.local.controls);
        a.suspend_controls(false);
        a.toggle_scope("controls");
        drain(a, b, &ar, &br);
        assert!(a.chats[0].pending);
        assert!(stops(b).is_some());
    }
    #[test]
    fn drafts_require_review_do_not_replace_local_work_and_never_execute() {
        let mut x = app().headless_runtime((390., 840.), rune::Env::default());
        let mut y = app().headless_runtime((390., 840.), rune::Env::default());
        let (a, b) = (&mut x.state, &mut y.state);
        let (ar, br) = (connected(a, true), connected(b, false));
        for s in [&mut *a, &mut *b] {
            s.toggle_scope("controls")
        }
        drain(a, b, &ar, &br);
        a.edit = TextEdit::new("local");
        b.edit = TextEdit::new("review only");
        b.send_peer_draft();
        drain(a, b, &ar, &br);
        assert!(a.devices.has_incoming());
        b.edit = TextEdit::new("second");
        b.send_peer_draft();
        drain(a, b, &ar, &br);
        assert!(b.devices.mirror.tasks.status.contains("declined"));
        assert_eq!(a.edit.text, "local");
        a.review_draft();
        assert_eq!(a.active, 1);
        assert_eq!(a.chats[0].draft, "local");
        assert_eq!(a.edit.text, "review only");
        assert!(!a.chats[1].pending && a.chats[1].messages.is_empty());
        b.send_task(Command::Draft {
            id: 1,
            text: "replay".into(),
        });
        drain(a, b, &ar, &br);
        assert!(!a.devices.has_incoming());
        assert!(!valid_text("bad\u{202e}"));
    }
}
