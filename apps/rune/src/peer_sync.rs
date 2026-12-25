//! Session-scoped replication. Never deserialize wire data into executable settings.
use super::*;
use sha2::{Digest, Sha256};
use std::collections::HashSet;

#[path = "peer_portable.rs"]
mod portable;
#[path = "peer_tasks.rs"]
pub(super) mod tasks;
type Fingerprint = [u8; 32];
#[derive(Default, Serialize, Deserialize, Clone, Copy)]
#[serde(deny_unknown_fields)]
struct Selection {
    generation: u32,
    chats: bool,
    browser: bool,
    #[serde(default)]
    scripts: bool,
    #[serde(default)]
    memory: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    mcp: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    agents: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    activity: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    controls: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    portable: bool,
}
#[derive(Serialize, Deserialize, Clone, Eq, PartialEq)]
#[serde(deny_unknown_fields)]
struct Display {
    dark: bool,
    engine: usize,
    always: bool,
}
impl Display {
    fn read(s: &State) -> Self {
        Self {
            dark: s.dark,
            engine: s.browser.prefs.engine,
            always: s.browser.prefs.always,
        }
    }
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Settings {
    revision: u64,
    display: Display,
    bookmarks: Vec<String>,
}
// Counts only. Never include prompts, titles, account labels or device commands.
#[derive(Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Activity {
    turns: usize,
    reviewing: usize,
    running: usize,
    finished: usize,
    total: usize,
}
impl Activity {
    fn read(chats: &[Chat]) -> Self {
        let mut a = Self::default();
        for c in chats.iter().filter(|c| c.pending) {
            a.turns += 1;
            a.reviewing += usize::from(c.offer.is_some());
            if let Some(batch) = &c.batch {
                let (active, done, total) = batch.progress();
                a.running += active;
                a.finished += done;
                a.total += total;
            }
        }
        a
    }
    fn valid(self) -> bool {
        self.reviewing <= self.turns
            && self.finished <= self.total
            && self.running <= self.total - self.finished
            && (self.turns > self.reviewing || self.total == 0)
    }
    fn label(self, name: &str) -> String {
        let name = if name.is_empty() { "Peer" } else { name };
        if self.turns == 0 {
            return format!("{name} · Idle");
        }
        let mut text = format!("{name} · Active chats: {}", self.turns);
        if self.reviewing > 0 {
            text.push_str(&format!(" · Awaiting review: {}", self.reviewing))
        }
        if self.total > 0 {
            text.push_str(&format!(
                " · Workers: {} running · {}/{} finished",
                self.running, self.finished, self.total
            ))
        }
        text
    }
}
impl Devices {
    pub(crate) fn remote_activity(&self) -> Option<String> {
        if !self.ready || !self.mirror.activity() {
            return None;
        }
        self.mirror.peer.map(|a| a.label(&self.remote))
    }
}
#[derive(Serialize, Deserialize)]
#[serde(tag = "op", deny_unknown_fields)]
enum Packet {
    Select {
        scope: Selection,
    },
    Changes {
        from: u32,
        to: u32,
        seq: u64,
        chats: Vec<Record>,
        #[serde(default)]
        scripts: Vec<scripts::Shared>,
        #[serde(default)]
        notes: Vec<memory::Note>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        servers: Vec<library::mcp::Endpoint>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        agents: Vec<profiles::Shared>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        components: Vec<library::sharing::Shared>,
        browser: Option<Settings>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        activity: Option<Activity>,
    },
    Task {
        from: u32,
        to: u32,
        request: tasks::Command,
    },
    Saved {
        seq: u64,
    },
}
#[derive(Default)]
pub(super) struct Mirror {
    pub available: bool,
    pub can_report: bool,
    pub can_control: bool,
    pub can_portable: bool,
    components: portable::Panel,
    suspended: bool,
    tasks: tasks::Panel,
    pub inviter: bool,
    last: Option<Activity>,
    peer: Option<Activity>,
    local: Selection,
    remote: Selection,
    sent: u64,
    received: u64,
    pending: Option<u64>,
    known: HashSet<Fingerprint>,
    notes: HashSet<memory::Note>,
    servers: HashSet<library::mcp::Endpoint>,
    agents: HashSet<profiles::Shared>,
    tools: HashSet<(String, String)>,
    links: HashSet<String>,
    display: Option<Display>,
    revision: u64,
    branches: usize,
    skipped: usize,
}
impl Mirror {
    fn activity(&self) -> bool {
        self.can_report && self.local.activity && self.remote.activity
    }
    fn chats(&self) -> bool {
        self.local.chats && self.remote.chats
    }
    fn agents(&self) -> bool {
        self.local.agents && self.remote.agents
    }
    fn mcp(&self) -> bool {
        self.local.mcp && self.remote.mcp
    }
    fn memory(&self) -> bool {
        self.local.memory && self.remote.memory
    }
    fn scripts(&self) -> bool {
        self.local.scripts && self.remote.scripts
    }
    fn browser(&self) -> bool {
        self.local.browser && self.remote.browser
    }
    fn reset(&mut self) {
        self.tasks.reset();
        self.components = Default::default();
        self.last = None;
        self.peer = None;
        self.pending = None;
        self.skipped = 0;
        self.known.clear();
        self.tools.clear();
        self.notes.clear();
        self.servers.clear();
        self.agents.clear();
        self.links.clear();
        self.display = None;
        self.revision = 0;
    }
}
pub(super) fn digest(project: &str, messages: &[Message]) -> Fingerprint {
    let mut h = Sha256::new();
    for field in std::iter::once(project).chain(messages.iter().map(|m| m.content.as_str())) {
        h.update((field.len() as u64).to_be_bytes());
        h.update(field.as_bytes());
    }
    h.finalize().into()
}
fn prefix(a: &Chat, b: &Chat) -> bool {
    a.project == b.project
        && a.messages.len() <= b.messages.len()
        && a.messages
            .iter()
            .zip(&b.messages)
            .all(|(x, y)| x.role == y.role && x.content == y.content)
}
// Only add turns to an unambiguous common history. Keep branches independent
// when a local reply is running or two devices worked from the same turn.
fn merge(chats: &mut Vec<Chat>, incoming: Chat) -> bool {
    let mut matches = None;
    let mut fork = false;
    for (i, c) in chats.iter().enumerate() {
        if c.messages.len() < 2 || c.project != incoming.project {
            continue;
        }
        if prefix(&incoming, c) {
            return false;
        }
        if c.messages[..2]
            .iter()
            .zip(&incoming.messages)
            .all(|(x, y)| x.content == y.content)
        {
            fork = true;
            if !c.pending
                && prefix(c, &incoming)
                && matches.is_none_or(|(_, n)| n < c.messages.len())
            {
                matches = Some((i, c.messages.len()));
            }
        }
    }
    if let Some((index, count)) = matches {
        let current = &mut chats[index];
        current.authors.resize(count / 2, "Local".into());
        current
            .authors
            .resize(incoming.messages.len() / 2, "Synced".into());
        current
            .messages
            .extend(incoming.messages.into_iter().skip(count));
        return false;
    }
    chats.push(incoming);
    fork
}

impl State {
    pub(crate) fn sync_after_save(&mut self) {
        if !self.devices.ready || !self.devices.mirror.available {
            return;
        }
        // Control tickets do not depend on a history write being acknowledged.
        self.refresh_peer_tasks();
        if !self.devices.ready || self.devices.mirror.pending.is_some() {
            return;
        }
        let display = Display::read(self);
        let d = &mut self.devices;
        let m = &mut d.mirror;
        let mut budget = MAX - 1024;
        let browser = if m.browser() {
            let changed = m.display.as_ref() != Some(&display);
            if changed {
                m.display = Some(display.clone());
                m.revision += 1;
            }
            let bookmarks: Vec<_> = self
                .browser
                .prefs
                .bookmarks
                .iter()
                .filter(|v| m.links.insert((*v).clone()))
                .cloned()
                .collect();
            if changed || !bookmarks.is_empty() {
                let settings = Settings {
                    revision: m.revision,
                    display,
                    bookmarks,
                };
                budget -= serde_json::to_vec(&settings).unwrap().len();
                Some(settings)
            } else {
                None
            }
        } else {
            None
        };
        let notes = if m.memory() {
            let list = self.book.exports(&mut m.notes);
            budget = budget.saturating_sub(serde_json::to_vec(&list).unwrap().len());
            list
        } else {
            vec![]
        };
        let components = if m.portable() {
            let list = m.components.take(budget);
            budget = budget.saturating_sub(serde_json::to_vec(&list).unwrap().len());
            list
        } else {
            vec![]
        };
        let agents = if m.agents() {
            let list = self.profiles.exports(&mut m.agents, budget);
            budget = budget.saturating_sub(serde_json::to_vec(&list).unwrap().len());
            list
        } else {
            vec![]
        };
        let servers = if m.mcp() {
            let list = self.mcp.exports(&mut m.servers);
            budget = budget.saturating_sub(serde_json::to_vec(&list).unwrap().len());
            list
        } else {
            vec![]
        };
        let scripts = if m.scripts() {
            let list = self.scripts.exports(&mut m.tools, budget);
            budget = budget.saturating_sub(serde_json::to_vec(&list).unwrap().len());
            list
        } else {
            vec![]
        };
        let mut chats = Vec::new();
        if m.chats() {
            for c in &self.chats {
                if c.pending || c.messages.is_empty() {
                    continue;
                }
                let id = digest(&c.project, &c.messages);
                if m.known.contains(&id) {
                    continue;
                }
                if m.known.len() >= 16384 {
                    self.sync_error("Session limit reached. Reconnect to sync again.");
                    return;
                }
                let record = Record {
                    title: String::new(),
                    updated: 0,
                    project: c.project.clone(),
                    messages: c.messages.clone(),
                };
                let size = serde_json::to_vec(&record).unwrap().len() + 1;
                if size > MAX - 1024 || !valid_record(&record) {
                    m.skipped += 1;
                    m.known.insert(id);
                    continue;
                }
                if chats.len() >= 500 || size > budget {
                    break;
                }
                budget -= size;
                m.known.insert(id);
                chats.push(record)
            }
        }
        let activity = m
            .activity()
            .then(|| Activity::read(&self.chats))
            .filter(|a| Some(*a) != m.last);
        if activity.is_none()
            && chats.is_empty()
            && browser.is_none()
            && scripts.is_empty()
            && notes.is_empty()
            && servers.is_empty()
            && components.is_empty()
            && agents.is_empty()
        {
            return;
        }
        if activity.is_some() {
            m.last = activity
        }
        m.sent += 1;
        m.pending = Some(m.sent);
        let packet = Packet::Changes {
            from: m.local.generation,
            to: m.remote.generation,
            seq: m.sent,
            chats,
            scripts,
            notes,
            servers,
            agents,
            components,
            browser,
            activity,
        };
        self.send_sync(packet);
    }
    fn sync_error(&mut self, text: &str) {
        self.devices.end();
        self.devices.status = text.into();
    }
    fn send_sync(&mut self, packet: Packet) {
        let bytes = serde_json::to_vec(&packet).unwrap();
        if bytes.len() >= MAX || !self.devices.enqueue(Command::Sync(bytes)) {
            self.sync_error("Sync interrupted. Pair again to reconcile local changes.")
        }
    }
    fn toggle_sync(&mut self, browser: bool) {
        self.toggle_scope(if browser { "browser" } else { "chats" })
    }
    fn toggle_scope(&mut self, scope: &str) {
        if !self.devices.ready || !self.devices.mirror.available {
            return;
        }
        if self.store.failed.get() {
            self.sync_error("Local storage unavailable. Fix it before syncing.");
            return;
        }
        let m = &mut self.devices.mirror;
        if (scope == "portable" && !m.can_portable)
            || (scope == "activity" && !m.can_report)
            || (scope == "controls" && (!m.can_control || m.suspended))
        {
            return;
        }
        m.local.generation += 1;
        if scope == "portable" {
            m.local.portable ^= true
        } else if scope == "controls" {
            m.local.controls ^= true
        } else if scope == "activity" {
            m.local.activity ^= true
        } else if scope == "agents" {
            m.local.agents ^= true
        } else if scope == "mcp" {
            m.local.mcp ^= true
        } else if scope == "memory" {
            m.local.memory ^= true
        } else if scope == "scripts" {
            m.local.scripts ^= true
        } else if scope == "browser" {
            m.local.browser ^= true
        } else {
            m.local.chats ^= true
        }
        m.reset();
        let scope = m.local;
        self.send_sync(Packet::Select { scope });
        self.sync_after_save();
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    pub(super) fn suspend_controls(&mut self, suspended: bool) {
        let m = &mut self.devices.mirror;
        if m.suspended == suspended || !m.can_control {
            return;
        }
        m.suspended = suspended;
        if suspended {
            if m.local.controls {
                m.local.controls = false;
                m.local.generation += 1;
                m.reset();
            }
        } else if m.local.generation > 0 {
            let scope = m.local;
            self.send_sync(Packet::Select { scope });
            self.sync_after_save();
        }
    }
    pub(super) fn peer_event(&mut self, event: Event) {
        #[cfg(not(target_arch = "wasm32"))]
        if matches!(event, Event::Restored(_)) {
            if !self.devices.approved || self.devices.ready {
                return;
            }
            self.devices.event(event);
            // Discard old acknowledgements and remote grants. Each side
            // advertises its current local selection again on the new wire.
            let m = &mut self.devices.mirror;
            let mut scope = m.local;
            scope.controls = false;
            *m = Mirror {
                available: true,
                can_report: m.can_report,
                can_control: m.can_control,
                can_portable: m.can_portable,
                inviter: m.inviter,
                local: scope,
                ..Default::default()
            };
            if scope.generation > 0 {
                self.send_sync(Packet::Select { scope });
            }
            return;
        }
        #[cfg(not(target_arch = "wasm32"))]
        if let Event::Received(ref bytes) = event
            && bytes.first() == Some(&super::models::TAG)
        {
            self.receive_model(&bytes[1..]);
            return;
        }
        let Event::Sync(bytes) = event else {
            self.devices.event(event);
            return;
        };
        if !self.devices.ready || !self.devices.mirror.available {
            return;
        }
        if bytes.len() >= MAX
            || serde_json::from_slice(&bytes)
                .ok()
                .is_none_or(|packet| self.apply_packet(packet).is_err())
        {
            self.sync_error("Sync paused. Invalid data or local storage unavailable.")
        }
    }
}

impl State {
    fn apply_packet(&mut self, packet: Packet) -> Result<(), ()> {
        let m = &mut self.devices.mirror;
        match packet {
            Packet::Select { scope } => {
                if scope.generation <= m.remote.generation {
                    return Ok(());
                }
                m.remote = scope;
                m.reset();
                self.sync_after_save();
            }
            Packet::Task { from, to, request } => {
                if m.controls() && from == m.remote.generation && to == m.local.generation {
                    self.receive_peer_task(request)?;
                }
            }
            Packet::Saved { seq } => {
                if m.pending == Some(seq) {
                    m.pending = None;
                    self.sync_after_save();
                }
            }
            Packet::Changes {
                from,
                to,
                seq,
                chats,
                scripts,
                notes,
                servers,
                agents,
                components,
                browser,
                activity,
            } => {
                if from != m.remote.generation || to != m.local.generation || seq <= m.received {
                    return Ok(());
                }
                let transient = chats.is_empty()
                    && browser.is_none()
                    && scripts.is_empty()
                    && notes.is_empty()
                    && servers.is_empty()
                    && components.is_empty()
                    && agents.is_empty();
                if (transient && activity.is_none())
                    || activity.is_some_and(|a| !m.activity() || !a.valid())
                    || !components.is_empty() && (!m.portable() || !m.components.valid(&components))
                    || !agents.is_empty() && !m.agents()
                    || !servers.is_empty() && !m.mcp()
                    || !notes.is_empty() && !m.memory()
                    || !scripts.is_empty() && !m.scripts()
                    || !chats.is_empty() && !m.chats()
                    || browser.is_some() && !m.browser()
                    || chats.len() > 500
                    || self.store.failed.get()
                    || m.known.len() + chats.len() > 16384
                {
                    return Err(());
                }
                if transient {
                    m.peer = activity;
                    m.received = seq;
                    self.send_sync(Packet::Saved { seq });
                    return Ok(());
                }
                let incoming = checked_chats(chats).map_err(|_| ())?;
                if let Some(settings) = &browser {
                    if settings.revision == 0
                        || settings.revision > 1_000_000_000
                        || settings.display.engine >= browser::ENGINES.len()
                        || settings.bookmarks.len() > 128
                        || settings
                            .bookmarks
                            .iter()
                            .any(|url| browser::checked(url).is_none())
                    {
                        return Err(());
                    }
                    let fresh: HashSet<_> = settings
                        .bookmarks
                        .iter()
                        .filter(|u| !m.links.contains(*u))
                        .collect();
                    if m.links.len() + fresh.len() > 4096 {
                        return Err(());
                    }
                }
                let agent_data = self.profiles.stage(agents)?;
                let incoming_servers = self.mcp.stage(servers)?;
                let received = self.book.stage(notes)?;
                if !scripts.is_empty() {
                    self.scripts.stage(scripts)?
                }
                self.book.receive(received);
                self.mcp.receive(incoming_servers);
                self.profiles.receive(agent_data);
                m.components.receive(components);
                if let Some(settings) = browser {
                    // The inviter wins concurrent edits. Later local changes
                    // advance the revision on either side without wall clocks.
                    if settings.revision > m.revision
                        || settings.revision == m.revision && !m.inviter
                    {
                        m.revision = settings.revision;
                        self.dark = settings.display.dark;
                        self.browser.prefs.engine = settings.display.engine;
                        self.browser.prefs.always = settings.display.always;
                        m.display = Some(settings.display);
                    }
                    for url in settings.bookmarks {
                        m.links.insert(url.clone());
                        if self.browser.prefs.bookmarks.contains(&url) {
                            continue;
                        }
                        if self.browser.prefs.bookmarks.len() < 128 {
                            self.browser.prefs.bookmarks.push(url)
                        } else {
                            m.skipped += 1
                        }
                    }
                }
                for chat in incoming {
                    let id = digest(&chat.project, &chat.messages);
                    if m.known.insert(id) && merge(&mut self.chats, chat) {
                        m.branches += 1
                    }
                }
                if activity.is_some() {
                    m.peer = activity
                }
                m.received = seq;
                self.save();
                if self.store.failed.get() {
                    return Err(());
                }
                if self.devices.ready {
                    self.send_sync(Packet::Saved { seq })
                }
            }
        }
        Ok(())
    }
}
pub(super) fn view(s: &State) -> El {
    let m = &s.devices.mirror;
    let label = |v: &str| text(v.to_owned()).wrap().color(tok::theme(s.dark).text);
    let mut body=col().w_full().gap(8.)
        .child(label("Automatic sync · this connection only"))
        .child(label("Enable matching options on both devices. Completed chats include project names and private messages. Browser sync shares full saved URLs, search engine, bookmark bar and theme. Deletions stay local."))
        .child(button("sync-chats",if m.local.chats{"Stop chat sync"}else{"Sync all chats"},m.local.chats,s.dark,|s|s.toggle_sync(false)))
        .child(button("sync-browser",if m.local.browser{"Stop browser sync"}else{"Sync bookmarks & appearance"},m.local.browser,s.dark,|s|s.toggle_sync(true)));
    if m.can_portable {
        body = body.child(portable::view(s))
    }
    if m.can_control {
        body = body.child(tasks::view(s))
    }
    if m.can_report {
        body=body.child(label("Live activity shares only counts of active chats, workers and pending reviews with another compatible Rune client."))
        .child(button("sync-activity",if m.local.activity{"Stop sharing activity"}else{"Share live activity"},m.local.activity,s.dark,|s|s.toggle_scope("activity")));
    }
    if let Some(summary) = s.devices.remote_activity() {
        body = body.child(label(&summary))
    }
    body=body.child(label("Script sync shares installed source files, including any private text inside them. Incoming files require review and separate activation."))
        .child(button("sync-tools",if m.local.scripts{"Stop script sync"}else{"Share installed scripts"},m.local.scripts,s.dark,|s|s.toggle_scope("scripts")));
    body=body.child(label("Share all saved profile and project notes. Private chat notes stay here. Review incoming notes in Memory before use."))
        .child(button("sync-memory",if m.local.memory{"Stop memory sync"}else{"Share profile & project notes"},m.local.memory,s.dark,|s|s.toggle_scope("memory")));
    body=body.child(label("Share only server names and HTTPS addresses individually marked for sync under Plugins & MCP. Incoming servers require review and stay disabled."))
        .child(button("sync-mcp",if m.local.mcp{"Stop MCP sync"}else{"Share selected MCP servers"},m.local.mcp,s.dark,|s|s.toggle_scope("mcp")));
    body=body.child(label("Send only prompts marked Allow prompt sync in Agents. Received roles need review. No rules, credentials, models or permissions."))
        .child(button("sync-agents",if m.local.agents{"Stop agent sync"}else{"Share selected agent prompts"},m.local.agents,s.dark,|s|s.toggle_scope("agents")));
    if s.profiles.waiting() > 0 {
        body = body.child(button(
            "received-agents",
            &format!("Review {} received roles", s.profiles.waiting()),
            false,
            s.dark,
            |s| {
                s.devices.open = false;
                s.open_profiles()
            },
        ))
    }
    if s.mcp.waiting() > 0 {
        body = body.child(button(
            "received-mcp",
            &format!("Review {} incoming servers", s.mcp.waiting()),
            false,
            s.dark,
            |s| {
                s.devices.open = false;
                s.history = false;
                s.library.show(true)
            },
        ));
    }
    if s.book.waiting() > 0 {
        body = body.child(button(
            "received-notes",
            &format!("Review {} incoming notes", s.book.waiting()),
            false,
            s.dark,
            |s| {
                s.devices.open = false;
                s.history = false;
                s.settings = false;
                s.note_editor.open = true;
            },
        ));
    }
    if s.scripts.waiting() > 0 {
        body = body.child(button(
            "received-scripts",
            &format!("Review {} received tools", s.scripts.waiting()),
            false,
            s.dark,
            |s| {
                s.devices.open = false;
                s.open_scripts()
            },
        ));
    }
    for (what, local, remote) in [
        ("Live activity", m.local.activity, m.remote.activity),
        ("MCP", m.local.mcp, m.remote.mcp),
        ("Portable plugins", m.local.portable, m.remote.portable),
        ("Agents", m.local.agents, m.remote.agents),
        ("Memory", m.local.memory, m.remote.memory),
        ("Scripts", m.local.scripts, m.remote.scripts),
        ("Chats", m.local.chats, m.remote.chats),
        ("Browser", m.local.browser, m.remote.browser),
    ] {
        let status = match (local, remote) {
            (true, true) => "Active",
            (true, false) => "Waiting for the other device",
            (false, true) => "Requested by the other device",
            _ => continue,
        };
        body = body.child(label(&format!("{what} · {status}")))
    }
    if m.portable()
        || m.chats()
        || m.browser()
        || m.scripts()
        || m.memory()
        || m.mcp()
        || m.agents()
    {
        body = body.child(label(if m.pending.is_some() {
            "Waiting for save confirmation…"
        } else {
            "Watching for saved changes"
        }));
        if m.branches > 0 {
            body = body.child(label(&format!(
                "{} conflicting histories kept separately.",
                m.branches
            )))
        }
        if m.skipped > 0 {
            body = body.child(label(&format!(
                "{} items skipped due to format or size limits.",
                m.skipped
            )))
        }
    }
    body
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    use std::sync::mpsc::{self, Receiver};
    fn turn(chat: &mut Chat, text: &str) {
        for role in ["user", "assistant"] {
            chat.messages.push(Message {
                role: role.into(),
                content: text.into(),
            })
        }
        chat.authors.push("Personal model".into());
    }
    pub(super) fn connected(s: &mut State, leader: bool) -> Receiver<Command> {
        let (tx, rx) = mpsc::sync_channel(8);
        s.devices.tx = Some(tx);
        s.devices.ready = true;
        s.devices.mirror.inviter = leader;
        s.peer_event(Event::SupportsSync {
            subscriptions: false,
            activity: true,
            tasks: true,
            portable: true,
        });
        rx
    }
    pub(super) fn drain(
        a: &mut State,
        b: &mut State,
        ar: &Receiver<Command>,
        br: &Receiver<Command>,
    ) {
        for _ in 0..32 {
            let mut progress = false;
            if let Ok(Command::Sync(data)) = ar.try_recv() {
                b.peer_event(Event::Sync(data));
                progress = true;
            }
            if let Ok(Command::Sync(data)) = br.try_recv() {
                a.peer_event(Event::Sync(data));
                progress = true;
            }
            assert!(a.devices.ready && b.devices.ready);
            if !progress {
                assert!(a.devices.mirror.pending.is_none() && b.devices.mirror.pending.is_none());
                return;
            }
        }
        panic!("unexpected sync echo")
    }
    #[test]
    fn staged_scripts_need_separate_consent_and_never_auto_enable() {
        let mut x = app().headless_runtime((375., 812.), rune::Env::default());
        let mut y = app().headless_runtime((900., 640.), rune::Env::default());
        let (a, b) = (&mut x.state, &mut y.state);
        let ar = connected(a, true);
        let br = connected(b, false);
        a.scripts.fixture();
        assert!(!a.scripts.rules().is_empty());
        a.toggle_scope("scripts");
        b.toggle_sync(false);
        drain(a, b, &ar, &br);
        assert_eq!(b.scripts.waiting(), 0);
        b.toggle_scope("scripts");
        drain(a, b, &ar, &br);
        assert_eq!(b.scripts.waiting(), 1);
        assert!(b.scripts.rules().is_empty());
        b.save();
        a.save();
        drain(a, b, &ar, &br);
        assert_eq!(a.scripts.waiting(), 0);
        assert_eq!(b.scripts.waiting(), 1);
    }
    #[test]
    fn old_peers_never_receive_unknown_activity_fields() {
        let mut x = app().headless_runtime((375., 812.), rune::Env::default());
        let a = &mut x.state;
        let ar = connected(a, true);
        a.peer_event(Event::SupportsSync {
            subscriptions: false,
            activity: false,
            tasks: false,
            portable: false,
        });
        a.toggle_scope("portable");
        a.toggle_scope("activity");
        assert!(ar.try_recv().is_err());
        a.toggle_scope("chats");
        let Command::Sync(bytes) = ar.try_recv().unwrap() else {
            panic!()
        };
        assert!(!String::from_utf8_lossy(&bytes).contains("activity"));
    }
    #[test]
    fn live_activity_is_mutual_transient_and_coalesces_while_unacknowledged() {
        let mut x = app().headless_runtime((375., 812.), rune::Env::default());
        let mut y = app().headless_runtime((375., 812.), rune::Env::default());
        let (a, b) = (&mut x.state, &mut y.state);
        let (ar, br) = (connected(a, true), connected(b, false));
        a.chats[0].draft = "secret".into();
        a.chats[0].pending = true;
        a.toggle_scope("activity");
        drain(a, b, &ar, &br);
        assert!(b.devices.remote_activity().is_none());
        b.toggle_scope("activity");
        drain(a, b, &ar, &br);
        assert_eq!(
            b.devices.remote_activity().unwrap(),
            "Peer · Active chats: 1"
        );
        a.chats[0].pending = false;
        a.sync_after_save();
        for _ in 0..21 {
            a.chats[0].pending ^= true;
            a.sync_after_save()
        }
        let Command::Sync(bytes) = ar.try_recv().unwrap() else {
            panic!()
        };
        assert!(!String::from_utf8_lossy(&bytes).contains("secret"));
        assert!(ar.try_recv().is_err());
        b.peer_event(Event::Sync(bytes));
        drain(a, b, &ar, &br);
        assert_eq!(
            b.devices.remote_activity().unwrap(),
            "Peer · Active chats: 1"
        );
        b.devices.remote = "QA tablet".into();
        b.devices.open = false;
        a.chats[0].pending = false;
        a.sync_after_save();
        drain(a, b, &ar, &br);
        assert_eq!(b.devices.remote_activity().unwrap(), "QA tablet · Idle");
        b.toggle_scope("activity");
        drain(a, b, &ar, &br);
        assert!(a.devices.remote_activity().is_none() && b.devices.remote_activity().is_none());
        assert!(
            !Activity {
                running: 1,
                finished: usize::MAX,
                total: usize::MAX,
                turns: 1,
                ..Default::default()
            }
            .valid()
        );
    }
    #[test]
    fn both_opt_in_before_changes_and_pending_drafts_are_private() {
        let mut x = app().headless_runtime((375., 812.), rune::Env::default());
        let mut y = app().headless_runtime((900., 640.), rune::Env::default());
        let (a, b) = (&mut x.state, &mut y.state);
        let ar = connected(a, true);
        let br = connected(b, false);
        a.devices.open = true;
        a.edit = TextEdit::new("private draft");
        a.chats[0].project = "shared".into();
        a.chats[0].instructions = "private instructions".into();
        a.browser.prefs.bookmarks = vec!["https://example.test/private".into()];
        turn(&mut a.chats[0], "hello");
        a.toggle_sync(false);
        drain(a, b, &ar, &br);
        assert!(b.chats[0].messages.is_empty() && b.chats.len() == 1);
        b.toggle_sync(false);
        drain(a, b, &ar, &br);
        assert_eq!(b.chats.len(), 2);
        assert_eq!(b.chats[1].project, "shared");
        assert!(b.chats[1].instructions.is_empty() && b.chats[1].draft.is_empty());
        assert!(b.browser.prefs.bookmarks.is_empty());
        turn(&mut b.chats[1], "new");
        b.save();
        drain(a, b, &ar, &br);
        assert_eq!(a.chats.len(), 1);
        assert_eq!(a.chats[0].messages.len(), 4);
        assert_eq!(a.chats[0].draft, "private draft");
        assert_eq!(a.edit.text, "private draft");
        // Each writer completes a different branch before delivery.
        turn(&mut b.chats[1], "second");
        turn(&mut a.chats[0], "first");
        a.save();
        b.save();
        drain(a, b, &ar, &br);
        assert_eq!((a.chats.len(), b.chats.len()), (2, 3));
        assert_eq!(a.devices.mirror.branches, 1);
        assert_eq!(b.devices.mirror.branches, 1);
        a.chats[0].pending = true;
        turn(&mut a.chats[0], "not finished");
        a.save();
        assert!(ar.try_recv().is_err());
        a.chats[0].pending = false;
        a.save();
        let Command::Sync(bytes) = ar.try_recv().unwrap() else {
            panic!()
        };
        assert!(!String::from_utf8_lossy(&bytes).contains("private"));
        b.toggle_sync(false);
        b.peer_event(Event::Sync(bytes));
        assert!(!b.chats.iter().any(|c| c.messages.len() > 6));
        drain(a, b, &ar, &br);
        x.frame(0.);
        assert!(x.find("sync-chats").is_some());
    }
    #[test]
    fn reconnect_reconciles_unacknowledged_and_offline_changes_only_after_new_selections() {
        let mut x = app().headless_runtime((375., 812.), rune::Env::default());
        let mut y = app().headless_runtime((900., 640.), rune::Env::default());
        let (a, b) = (&mut x.state, &mut y.state);
        let ar = connected(a, true);
        let br = connected(b, false);
        for s in [&mut *a, &mut *b] {
            s.devices.approved = true;
            s.toggle_sync(false);
        }
        drain(a, b, &ar, &br);
        turn(&mut a.chats[0], "queued");
        a.save();
        assert!(a.devices.mirror.pending.is_some());
        // Drop the original wire with an unsent packet, and work offline.
        for s in [&mut *a, &mut *b] {
            s.peer_event(Event::Interrupted);
        }
        turn(&mut a.chats[0], "while offline");
        turn(&mut b.chats[0], "other device");
        b.edit = TextEdit::new("private draft");
        a.save();
        b.save();
        let rejoin = |s: &mut State| {
            let (tx, rx) = mpsc::sync_channel(8);
            s.peer_event(Event::Restored(tx));
            assert!(matches!(rx.try_recv(), Ok(Command::Name(_))));
            assert!(!s.devices.mirror.chats());
            assert!(s.devices.mirror.pending.is_none());
            rx
        };
        let left = rejoin(a);
        let right = rejoin(b);
        drain(a, b, &left, &right);
        assert_eq!(a.chats.len(), 2);
        assert_eq!(b.chats.len(), 2);
        assert_eq!(b.chats[1].messages.len(), 4);
        assert_eq!(b.chats[1].messages[2].content, "while offline");
        assert_eq!(a.chats[1].messages[0].content, "other device");
        assert!(a.chats[1].draft.is_empty());
        assert_eq!(b.edit.text, "private draft");
        a.devices.end();
        let (tx, rx) = mpsc::sync_channel(8);
        a.peer_event(Event::Restored(tx));
        assert!(rx.try_recv().is_err() && !a.devices.ready && !a.devices.approved);
    }
    #[test]
    fn shared_agent_profiles_require_two_consents_and_never_activate_or_relay() {
        let mut x = app().headless_runtime((375., 812.), rune::Env::default());
        let mut y = app().headless_runtime((900., 640.), rune::Env::default());
        let (a, b) = (&mut x.state, &mut y.state);
        let ar = connected(a, true);
        let br = connected(b, false);
        a.profiles.fixture();
        a.toggle_scope("agents");
        b.toggle_scope("chats");
        drain(a, b, &ar, &br);
        assert_eq!(b.profiles.waiting(), 0);
        b.toggle_scope("agents");
        drain(a, b, &ar, &br);
        let book = b.store.restore().profiles;
        assert_eq!(book.waiting(), 1);
        assert!(book.instructions(&b.chats[0]).is_empty());
        assert!(book.exports(&mut HashSet::new(), MAX).is_empty());
        assert!(
            !serde_json::to_string(&book)
                .unwrap()
                .contains("Unshared text")
        );
    }
    #[test]
    fn mcp_sync_requires_two_sides_and_per_address_opt_in() {
        let mut x = app().headless_runtime((375., 812.), rune::Env::default());
        let mut y = app().headless_runtime((900., 640.), rune::Env::default());
        let (a, b) = (&mut x.state, &mut y.state);
        let ar = connected(a, true);
        let br = connected(b, false);
        a.mcp.fixture();
        a.toggle_scope("mcp");
        b.toggle_scope("chats");
        drain(a, b, &ar, &br);
        assert_eq!(b.mcp.waiting(), 0);
        b.toggle_scope("mcp");
        drain(a, b, &ar, &br);
        assert_eq!(b.mcp.waiting(), 1);
        let saved = b.store.restore().mcp;
        assert_eq!(saved.waiting(), 1);
        assert!(saved.exports(&mut HashSet::new()).is_empty());
        assert!(!serde_json::to_string(&saved).unwrap().contains("private"));
    }
    #[test]
    fn memory_review_is_local_and_independent() {
        let mut x = app().headless_runtime((375., 812.), rune::Env::default());
        let mut y = app().headless_runtime((900., 640.), rune::Env::default());
        let (a, b) = (&mut x.state, &mut y.state);
        let ar = connected(a, true);
        let br = connected(b, false);
        a.book = serde_json::from_str(r#"{"notes":[{"project":null,"text":"shared"}],"inbox":[]}"#)
            .unwrap();
        a.chats[0].notes.push("private".into());
        a.toggle_scope("memory");
        b.toggle_scope("chats");
        drain(a, b, &ar, &br);
        assert_eq!(b.book.waiting(), 0);
        b.toggle_scope("memory");
        drain(a, b, &ar, &br);
        assert_eq!(b.book.waiting(), 1);
        b.chats[0].recall = true;
        assert!(b.book.context(&b.chats[0]).is_empty());
        let stored = b.store.restore().book;
        assert_eq!(stored.waiting(), 1);
        assert!(!serde_json::to_string(&stored).unwrap().contains("private"));
    }
    #[test]
    fn browser_sync_is_independent_and_concurrent_edits_converge() {
        let mut x = app().headless_runtime((375., 812.), rune::Env::default());
        let mut y = app().headless_runtime((900., 640.), rune::Env::default());
        let (a, b) = (&mut x.state, &mut y.state);
        let ar = connected(a, true);
        let br = connected(b, false);
        turn(&mut a.chats[0], "sensitive");
        a.dark = false;
        b.dark = true;
        a.browser.prefs.bookmarks = vec!["https://first.test/".into()];
        b.browser.prefs.bookmarks = vec!["https://second.test/".into()];
        a.toggle_sync(true);
        b.toggle_sync(true);
        drain(a, b, &ar, &br);
        assert!(!a.dark && !b.dark);
        assert!(b.chats[0].messages.is_empty() && b.chats.len() == 1);
        assert_eq!(
            (
                a.browser.prefs.bookmarks.len(),
                b.browser.prefs.bookmarks.len()
            ),
            (2, 2)
        );
        b.browser.prefs.always = true;
        b.save();
        drain(a, b, &ar, &br);
        assert!(a.browser.prefs.always);
        a.browser.prefs.engine = 1;
        b.browser.prefs.engine = 2;
        a.save();
        b.save();
        drain(a, b, &ar, &br);
        assert_eq!((a.browser.prefs.engine, b.browser.prefs.engine), (1, 1));
        let invalid = Packet::Changes {
            from: 1,
            to: 1,
            seq: 5,
            chats: vec![],
            scripts: vec![],
            notes: vec![],
            servers: vec![],
            agents: vec![],
            components: vec![],
            activity: None,
            browser: Some(Settings {
                revision: 9,
                display: Display::read(a),
                bookmarks: vec!["javascript:void(0)".into()],
            }),
        };
        b.peer_event(Event::Sync(serde_json::to_vec(&invalid).unwrap()));
        assert!(!b.devices.ready);
        assert_eq!(b.browser.prefs.bookmarks.len(), 2);
    }
}
