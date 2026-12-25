//! User-reviewed chat transfer. Transport payloads never deserialize into live client state.
use super::*;
use rune::prefs::Prefs;
#[path = "peer_files.rs"]
mod files;
#[path = "history_import.rs"]
mod migration;
#[cfg(not(target_arch = "wasm32"))]
#[path = "peer_models.rs"]
pub(crate) mod models;
#[path = "peer_sync.rs"]
mod sync;
#[cfg(not(target_arch = "wasm32"))]
#[path = "peer_tls.rs"]
mod tls;
#[cfg(target_arch = "wasm32")]
#[path = "peer_web.rs"]
mod web;
const MAX: usize = 4 * 1024 * 1024;
#[derive(Serialize, Deserialize)]
struct Archive {
    version: u8,
    chats: Vec<Record>,
}
#[derive(Serialize, Deserialize)]
struct Record {
    title: String,
    updated: u64,
    #[serde(default)]
    project: String,
    messages: Vec<Message>,
}
fn encode(chats: &[Chat]) -> Result<Vec<u8>, String> {
    let chats: Vec<_> = chats
        .iter()
        .filter(|c| !c.messages.is_empty() && !c.pending)
        .map(|c| {
            let title = c.messages[0].content.chars().take(60).collect();
            Record {
                title,
                updated: 0,
                project: c.project.clone(),
                messages: c.messages.clone(),
            }
        })
        .collect();
    if chats.is_empty() {
        return Err("No completed chats in this selection.".into());
    }
    let data =
        serde_json::to_vec(&Archive { version: 1, chats }).map_err(|_| "Invalid chat data.")?;
    decode(&data)?;
    Ok(data)
}
fn decode(data: &[u8]) -> Result<Vec<Chat>, String> {
    let bad = "Invalid conversation. Only complete text turns can be imported.";
    if data.len() > MAX {
        return Err("Transfer limit is 4 MiB. Choose a smaller selection.".into());
    }
    let archive: Archive = serde_json::from_slice(data).map_err(|_| bad)?;
    if archive.version != 1 || !(1..=500).contains(&archive.chats.len()) {
        return Err(bad.into());
    }
    checked_chats(archive.chats)
}
fn valid_record(c: &Record) -> bool {
    let n = c.messages.len();
    !(c.project.len() > 256
        || c.project.chars().any(char::is_control)
        || n == 0
        || n > 20000
        || n % 2 != 0
        || c.messages.iter().enumerate().any(|(i, m)| {
            m.content.len() > 2_000_000 || m.role != if i % 2 == 0 { "user" } else { "assistant" }
        }))
}
fn checked_chats(chats: Vec<Record>) -> Result<Vec<Chat>, String> {
    let bad = "Invalid conversation. Only complete text turns can be imported.";
    chats
        .into_iter()
        .map(|c| {
            let n = c.messages.len();
            if !valid_record(&c) {
                return Err(bad.into());
            }
            Ok(Chat {
                project: c.project,
                authors: vec!["Imported".into(); n / 2],
                messages: c.messages,
                ..Default::default()
            })
        })
        .collect()
}
fn duplicate(a: &Chat, b: &Chat) -> bool {
    a.project == b.project
        && a.messages.len() == b.messages.len()
        && a.messages
            .iter()
            .zip(&b.messages)
            .all(|(x, y)| x.role == y.role && x.content == y.content)
}
enum Command {
    #[cfg(all(test, not(target_arch = "wasm32")))]
    Interrupt,
    Confirm,
    Name(String),
    Send(Vec<u8>),
    #[cfg(not(target_arch = "wasm32"))]
    Model(Vec<u8>),
    Sync(Vec<u8>),
}
enum Event {
    #[cfg(not(target_arch = "wasm32"))]
    Interrupted,
    #[cfg(not(target_arch = "wasm32"))]
    Restored(std::sync::mpsc::SyncSender<Command>),
    Sync(Vec<u8>),
    SupportsSync {
        subscriptions: bool,
        activity: bool,
        tasks: bool,
        portable: bool,
    },
    Offer(String),
    Compare(String),
    Ready {
        names: bool,
    },
    Name(String),
    Received(Vec<u8>),
    Sent,
    Closed,
}
// Labels are display-only. Never derive a device identity or permission from one.
pub(super) fn stops(s: &State) -> Option<El> {
    sync::tasks::stops(s)
}
fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name == name.trim()
        && name.encode_utf16().count() <= 40
        && name.chars().any(char::is_alphanumeric)
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || " ._()-".contains(c))
}
struct Identity {
    prefs: Prefs,
    name: String,
    editor: TextEdit,
}
impl Identity {
    fn from_prefs(prefs: Prefs) -> Self {
        let name = prefs
            .get::<String>("name")
            .filter(|v| valid_name(v))
            .unwrap_or_else(|| "Mygent".into());
        Self {
            prefs,
            editor: TextEdit::new(name.clone()),
            name,
        }
    }
}
impl Default for Identity {
    fn default() -> Self {
        #[cfg(test)]
        let prefs = Prefs::memory();
        #[cfg(not(test))]
        let prefs = Prefs::open("app.mygent.rune.device");
        Self::from_prefs(prefs)
    }
}
#[derive(Default)]
pub struct Devices {
    pub open: bool,
    identity: Identity,
    file: files::Transfer,
    migration: migration::Panel,
    mirror: sync::Mirror,
    #[cfg(not(target_arch = "wasm32"))]
    pub(crate) loans: models::Panel,
    remote: String,
    names: bool,
    running: bool,
    ready: bool,
    approved: bool,
    epoch: u64,
    pub(crate) incoming: Vec<Chat>,
    status: String,
    code: String,
    #[cfg(not(target_arch = "wasm32"))]
    address: TextEdit,
    offer: TextEdit,
    input: TextEdit,
    #[cfg(not(target_arch = "wasm32"))]
    tx: Option<std::sync::mpsc::SyncSender<Command>>,
    #[cfg(target_arch = "wasm32")]
    hook: Option<wasm_bindgen::closure::Closure<dyn Fn(String, String)>>,
}
impl Devices {
    pub(crate) fn has_incoming(&self) -> bool {
        !self.incoming.is_empty()
            || self.file.pending()
            || self.mirror.has_draft()
            || self.mirror.has_components()
    }
    pub(crate) fn paired(&self) -> bool {
        self.ready && self.approved
    }
    fn end(&mut self) {
        #[cfg(target_arch = "wasm32")]
        web::disconnect();
        #[cfg(target_arch = "wasm32")]
        {
            self.hook = None;
        }
        #[cfg(not(target_arch = "wasm32"))]
        {
            self.loans = Default::default();
            self.tx = None;
        }
        self.epoch += 1;
        self.ready = false;
        self.approved = false;
        self.running = false;
        self.names = false;
        self.file = Default::default();
        self.mirror = Default::default();
        self.remote.clear();
        self.incoming.clear();
        self.status.clear();
        self.code.clear();
        self.offer = TextEdit::default();
        self.input = TextEdit::default();
    }
    fn rename(&mut self) {
        let name = self.identity.editor.text.trim().to_owned();
        if !valid_name(&name) {
            self.status = "Use up to 40 letters, numbers, spaces or . _ ( ) -".into();
            return;
        }
        if self.identity.prefs.set("name", &name).is_err() {
            self.status = "Could not save your device name.".into();
            return;
        }
        self.identity.editor = TextEdit::new(name.clone());
        self.identity.name = name.clone();
        self.status = "Device name saved.".into();
        if self.ready && self.names {
            self.send(Command::Name(name))
        }
    }
    fn event(&mut self, event: Event) {
        match event {
            #[cfg(not(target_arch = "wasm32"))]
            Event::Interrupted => {
                self.loans.clear();
                self.ready = false;
                self.code.clear();
                self.status =
                    "Connection lost. Reconnecting to the verified device for up to five minutes…"
                        .into();
            }
            #[cfg(not(target_arch = "wasm32"))]
            Event::Restored(tx) => {
                if self.approved && !self.ready {
                    self.tx = Some(tx);
                    self.event(Event::Ready { names: true });
                }
            }
            Event::SupportsSync {
                subscriptions,
                activity,
                tasks,
                portable,
            } => {
                #[cfg(not(target_arch = "wasm32"))]
                {
                    self.loans.supported = subscriptions;
                }
                #[cfg(target_arch = "wasm32")]
                let _ = subscriptions;
                self.mirror.can_portable = portable;
                self.mirror.can_control = tasks;
                self.mirror.available = true;
                self.mirror.can_report = activity;
            }
            Event::Sync(_) => {} // Handled by State::peer_event before dispatch.
            Event::Offer(text) => {
                self.offer = TextEdit::new(text);
                self.status = "Send this code privately. Keep both devices open.".into()
            }
            Event::Compare(code) => {
                self.code = code;
                self.status = "Compare the full code on both screens.".into();
                self.offer = TextEdit::default();
                self.input = TextEdit::default()
            }
            Event::Ready { names } => {
                if !self.approved || self.ready {
                    return;
                }
                self.ready = true;
                self.names = names;
                self.status = "Connected · X25519 + ML-KEM-768".into();
                if names {
                    self.send(Command::Name(self.identity.name.clone()))
                }
            }
            Event::Name(name) => {
                if self.ready && self.names && valid_name(&name) {
                    self.remote = name
                }
            }
            Event::Sent => self.status = "Sent. The recipient decides whether to import.".into(),
            Event::Received(data) if data.first() == Some(&files::MAGIC) => {
                self.received_file(data)
            }
            Event::Received(data) => {
                if !self.incoming.is_empty() {
                    self.status =
                        "Another transfer arrived during review. Ask the sender to retry.".into();
                    return;
                }
                match decode(&data) {
                    Ok(chats) => {
                        self.incoming = chats;
                        self.status = "Review the incoming conversation list.".into()
                    }
                    Err(e) => self.status = e,
                }
            }
            Event::Closed => {
                let pending = std::mem::take(&mut self.incoming);
                self.end();
                self.incoming = pending;
                self.status =
                    "Disconnected. Check the invitation, network route and permissions.".into();
            }
        }
    }
    fn send(&mut self, cmd: Command) {
        self.enqueue(cmd);
    }
    fn enqueue(&mut self, cmd: Command) -> bool {
        #[cfg(not(target_arch = "wasm32"))]
        if self.tx.as_ref().is_none_or(|t| t.try_send(cmd).is_err()) {
            self.status = "Cannot send yet. Check the connection.".into();
            return false;
        }
        #[cfg(target_arch = "wasm32")]
        web::send(cmd);
        true
    }
}
impl State {
    #[cfg(not(target_arch = "wasm32"))]
    fn start_link(&mut self, join: bool) {
        let p = &mut self.devices;
        let start = if join {
            let code = p.input.text.trim();
            if tls::address(code).is_none() {
                p.status = "Paste a complete native invitation.".into();
                return;
            }
            tls::Start::Join(code.to_owned())
        } else {
            let addr = p.address.text.trim();
            if addr.parse::<std::net::SocketAddr>().is_err() {
                p.status =
                    "Enter this device's IP address and a port. Port 0 selects a free port.".into();
                return;
            }
            tls::Start::Listen(addr.to_owned())
        };
        p.end();
        p.running = true;
        p.mirror.inviter = !join;
        p.status = "Opening direct connection…".into();
        let (tx, rx) = std::sync::mpsc::sync_channel(8);
        p.tx = Some(tx);
        let epoch = p.epoch;
        let handle = self.handle.clone();
        std::thread::spawn(move || {
            let report = move |event| {
                handle.update(move |s, _| {
                    if epoch == s.devices.epoch {
                        s.peer_event(event)
                    }
                });
            };
            let _ = tls::run(start, rx, &report);
            report(Event::Closed);
        });
    }
    fn send_chats(&mut self, scope: u8) {
        if !self.devices.ready {
            return;
        }
        let active = &self.chats[self.active];
        let data = match scope {
            0 => encode(std::slice::from_ref(active)),
            1 if !active.project.is_empty() => encode(
                &self
                    .chats
                    .iter()
                    .filter(|c| c.project == active.project)
                    .cloned()
                    .collect::<Vec<_>>(),
            ),
            2 => encode(&self.chats),
            _ => return,
        };
        match data {
            Ok(bytes) => self.devices.send(Command::Send(bytes)),
            Err(e) => self.devices.status = e,
        }
    }
    fn accept_import(&mut self) {
        let before = self.chats.len();
        for chat in std::mem::take(&mut self.devices.incoming) {
            if !self.chats.iter().any(|c| duplicate(c, &chat)) {
                self.chats.push(chat)
            }
        }
        self.save();
        self.devices.status = format!(
            "{} new chats. Existing conversations preserved.",
            self.chats.len() - before
        );
    }
}
pub fn view(s: &State) -> El {
    let d = &s.devices;
    let t = tok::theme(s.dark);
    let label = |v: &str| text(v.to_owned()).wrap().color(t.text);
    let input = |v: &TextEdit, key: &str, hint: &str| {
        text_input(v, type_::BODY)
            .single_line()
            .key(key.to_owned())
            .placeholder(hint.to_owned(), t.text_secondary)
            .label(hint.to_owned())
            .color(t.text)
            .w_full()
            .h(44.)
    };
    let mut content = col()
        .w_full()
        .gap(10.)
        .child(label(&format!("This device · {}", d.identity.name)))
        .child(
            input(&d.identity.editor, "device-name", "Device name")
                .on_edit(|s: &mut State| &mut s.devices.identity.editor),
        )
        .child(button(
            "save-device-name",
            "Save name",
            false,
            s.dark,
            |s| s.devices.rename(),
        ))
        .child(label(
            "Your saved name is shared after both devices confirm the pairing code.",
        ))
        .child(label(&d.status));
    if d.ready {
        let peer = if !d.names {
            "Chat transfer only"
        } else if d.remote.is_empty() {
            "Name unavailable"
        } else {
            &d.remote
        };
        content = content.child(label(&format!("Connected peer · {peer}")));
    }
    if !d.running && d.incoming.is_empty() {
        #[cfg(not(target_arch = "wasm32"))]
        {
            content = content
                .child(button(
                    "invite-local",
                    "Create local network invitation",
                    true,
                    s.dark,
                    |s| {
                        // Determine the outbound interface without sending a packet.
                        let address = std::net::UdpSocket::bind("0.0.0.0:0").and_then(|socket| {
                            socket.connect("192.0.2.1:9")?;
                            socket.local_addr()
                        });
                        if let Ok(std::net::SocketAddr::V4(local)) = address
                            && local.ip().is_private()
                        {
                            s.devices.address = TextEdit::new(&format!("{}:0", local.ip()));
                            s.start_link(false);
                        } else {
                            s.devices.status =
                                "No private IPv4 route found. Enter the local address manually."
                                    .into();
                        }
                    },
                ))
                .child(
                    input(&d.input, "invite-input", "Paste a trusted invitation")
                        .on_edit(|s: &mut State| &mut s.devices.input),
                );
            if let Some(dest) = tls::address(&d.input.text) {
                content = content.child(button(
                    "invite-join",
                    &format!("Connect to {dest}"),
                    true,
                    s.dark,
                    |s| s.start_link(true),
                ))
            }
            content=content.child(label("Keep both apps open. Invitations expire in five minutes. Compare the code on both devices before connecting."))
                .child(input(&d.address,"bind-address","Manual IP and port · 192.168.1.2:0").on_edit(|s:&mut State|&mut s.devices.address))
                .child(button("invite","Use manual address",false,s.dark,|s|s.start_link(false)));
        }
        #[cfg(target_arch = "wasm32")]
        {
            content=content.child(label("Direct WebRTC pairing with a Mygent web client. Exchange the invitation and reply privately."))
 .child(button("invite","Create invitation",false,s.dark,|s|s.web_link("offer")))
 .child(input(&d.input,"invite-input","Invitation").on_edit(|s:&mut State|&mut s.devices.input))
 .child(button("answer","Answer invitation",false,s.dark,|s|s.web_link("answer")))
        }
    }
    if !d.offer.text.is_empty() {
        content = content.child(
            el().key("copy-invitation")
                .role("button")
                .label("Copy invitation")
                .focusable(true)
                .h(40.)
                .w_full()
                .center()
                .radius(10.)
                .fill(t.card)
                .child(text("Copy invitation").font(type_::BODY).color(t.text))
                .on_press(|s: &mut State, tx: &mut rune::Tx| {
                    if !s.devices.offer.text.is_empty() {
                        tx.copy(s.devices.offer.text.clone())
                    }
                }),
        );
        #[cfg(not(target_arch = "wasm32"))]
        if let Some(address) = tls::address(&d.offer.text) {
            content = content.child(label(&format!("Listening on {address}")));
        }
        content = content.child(
            input(&d.offer, "invite-code", "Your code · select and copy")
                .on_edit(|s: &mut State| &mut s.devices.offer),
        );
        #[cfg(target_arch = "wasm32")]
        if d.offer.text.contains("\"type\":\"offer\"") {
            content = content
                .child(
                    input(&d.input, "invite-answer", "Paste reply")
                        .on_edit(|s: &mut State| &mut s.devices.input),
                )
                .child(button("finish", "Apply reply", true, s.dark, |s| {
                    s.web_link("finish")
                }))
        }
    }
    if !d.code.is_empty() && !d.ready {
        content = content.child(label(&d.code));
        if !d.approved {
            content = content.child(button(
                "confirm-peer",
                "Both codes match",
                true,
                s.dark,
                |s| {
                    s.devices.approved = true;
                    s.devices.status = "Waiting for confirmation on the other device.".into();
                    s.devices.send(Command::Confirm)
                },
            ))
        }
    }
    if d.ready {
        if d.paired() {
            #[cfg(not(target_arch = "wasm32"))]
            if d.loans.supported {
                content = content.child(models::view(s));
            }
            content = content.child(files::view(s));
        }
        if d.mirror.available {
            content = content.child(sync::view(s));
        }
        content=content.child(label("Share completed messages only. Review chats for private content. Drafts, settings, model files and credentials stay here."));
        for (scope, title) in ["Send current chat", "Send project chats", "Send all chats"]
            .iter()
            .enumerate()
        {
            if scope == 1 && s.chats[s.active].project.is_empty() {
                continue;
            }
            content = content.child(button(
                &format!("send-{scope}"),
                title,
                false,
                s.dark,
                move |s| s.send_chats(scope as u8),
            ))
        }
    }
    if !d.incoming.is_empty() {
        content = content.child(label(&format!("{} chats for review", d.incoming.len())));
        for chat in &d.incoming {
            content = content.child(label(&format!(
                "{} · {} messages · {}",
                chat.project,
                chat.messages.len(),
                chat.messages[0]
                    .content
                    .chars()
                    .take(96)
                    .collect::<String>()
            )))
        }
        content = content
            .child(button(
                "accept-import",
                "Import as separate chats",
                true,
                s.dark,
                State::accept_import,
            ))
            .child(button("reject-import", "Discard", false, s.dark, |s| {
                s.devices.incoming.clear()
            }))
    }
    if d.running {
        content = content.child(button("end-link", "Disconnect", false, s.dark, |s| {
            s.devices.end()
        }))
    } else {
        content = content.child(migration::view(s));
    }
    col()
        .key("device-panel")
        .grow(1.)
        .min_w(0.)
        .h_full()
        .padding(16.)
        .gap(12.)
        .child(
            row()
                .items_center()
                .child(text("Devices").font(type_::TITLE).grow(1.).color(t.text))
                .child(button("peer-close", "Back to chat", false, s.dark, |s| {
                    s.devices.open = false;
                    s.devices.migration = Default::default()
                })),
        )
        .child(
            col()
                .grow(1.)
                .min_h(0.)
                .scroll(ScrollSpec::default())
                .child(content),
        )
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    use std::{
        sync::mpsc::{self, Receiver, SyncSender},
        thread,
        time::Duration,
    };
    pub(super) fn link(start: tls::Start) -> (SyncSender<Command>, Receiver<Event>) {
        let (tx, rx) = mpsc::sync_channel(2);
        let (events, out) = mpsc::channel();
        thread::spawn(move || {
            if let Err(err) = tls::run(start, rx, |evt| {
                let _ = events.send(evt);
            }) {
                eprintln!("Test link ended: {err:?}")
            }
        });
        (tx, out)
    }
    pub(super) fn next(rx: &Receiver<Event>) -> Event {
        rx.recv_timeout(Duration::from_secs(5))
            .expect("expected event")
    }
    #[test]
    fn direct_hybrid_pair_requires_both_approvals_and_transfers_bidirectionally() {
        let (a, ar) = link(tls::Start::Listen("127.0.0.1:0".into()));
        let Event::Offer(invite) = next(&ar) else {
            panic!()
        };
        let (b, br) = link(tls::Start::Join(invite));
        let (Event::Compare(x), Event::Compare(y)) = (next(&ar), next(&br)) else {
            panic!()
        };
        assert_eq!(x, y);
        for endpoint in [&ar, &br] {
            assert!(matches!(
                next(endpoint),
                Event::SupportsSync {
                    subscriptions: true,
                    activity: true,
                    tasks: true,
                    portable: true
                }
            ));
        }
        a.send(Command::Confirm).unwrap();
        assert!(br.recv_timeout(Duration::from_millis(300)).is_err());
        b.send(Command::Confirm).unwrap();
        let mut left = Devices {
            tx: Some(a.clone()),
            approved: true,
            ..Default::default()
        };
        let mut right = Devices {
            tx: Some(b.clone()),
            approved: true,
            ..Default::default()
        };
        left.identity.editor = TextEdit::new("Мій ноутбук");
        left.rename();
        right.identity.editor = TextEdit::new("Tablet 2");
        right.rename();
        left.event(next(&ar));
        right.event(next(&br));
        assert!(left.names && right.names);
        left.event(next(&ar));
        right.event(next(&br));
        assert_eq!(left.remote, "Tablet 2");
        assert_eq!(right.remote, "Мій ноутбук");
        right.identity.editor = TextEdit::new("Phone");
        right.rename();
        left.event(next(&ar));
        assert_eq!(left.remote, "Phone");
        left.identity.editor = TextEdit::new("Laptop");
        left.rename();
        right.event(next(&br));
        assert_eq!(right.remote, "Laptop");
        assert!(left.incoming.is_empty() && right.incoming.is_empty());
        // Simultaneous transfers must make progress past the TCP buffer limit.
        a.send(Command::Sync(vec![6; 3_900_000])).unwrap();
        b.send(Command::Sync(vec![7; 3_900_000])).unwrap();
        for (endpoint, value) in [(&ar, 7), (&br, 6)] {
            let Event::Sync(bytes) = next(endpoint) else {
                panic!()
            };
            assert_eq!(bytes.len(), 3_900_000);
            assert!(bytes.iter().all(|b| *b == value));
        }
        for (send, rx, peer) in [(&a, &ar, &br), (&b, &br, &ar)] {
            let bytes = "Запит ".repeat(48000).into_bytes();
            send.send(Command::Send(bytes.clone())).unwrap();
            assert!(matches!(next(rx), Event::Sent));
            let Event::Received(received) = next(peer) else {
                panic!()
            };
            assert_eq!(received.len(), bytes.len());
            assert!(received == bytes);
            let binary = vec![0xff; 400_001];
            send.send(Command::Send(files::encode("пакет.zip", &binary).unwrap()))
                .unwrap();
            assert!(matches!(next(rx), Event::Sent));
            let Event::Received(data) = next(peer) else {
                panic!()
            };
            assert_eq!(files::unpack(&data), Some(("пакет.zip", binary.as_slice())));
        }
    }
    #[test]
    fn confirmed_native_links_reauthenticate_and_resume_on_new_queues() {
        let (a, ar) = link(tls::Start::Listen("127.0.0.1:0".into()));
        let Event::Offer(code) = next(&ar) else {
            panic!()
        };
        let (b, br) = link(tls::Start::Join(code));
        for events in [&ar, &br] {
            assert!(matches!(next(events), Event::Compare(_)));
            assert!(matches!(
                next(events),
                Event::SupportsSync {
                    subscriptions: true,
                    activity: true,
                    tasks: true,
                    portable: true
                }
            ));
        }
        for sender in [&a, &b] {
            sender.send(Command::Confirm).unwrap()
        }
        for events in [&ar, &br] {
            assert!(matches!(next(events), Event::Ready { .. }))
        }
        a.send(Command::Interrupt).unwrap();
        for events in [&ar, &br] {
            assert!(matches!(next(events), Event::Interrupted))
        }
        let Event::Restored(s) = next(&ar) else {
            panic!()
        };
        let Event::Restored(t) = next(&br) else {
            panic!()
        };
        assert!(a.send(Command::Confirm).is_err() && b.send(Command::Confirm).is_err());
        s.send(Command::Sync(vec![8, 9])).unwrap();
        t.send(Command::Sync(vec![1, 2])).unwrap();
        assert!(matches!(next(&ar),Event::Sync(bytes) if bytes==[1,2]));
        assert!(matches!(next(&br),Event::Sync(bytes) if bytes==[8,9]));
        drop(s);
        assert!(br.recv_timeout(Duration::from_secs(2)).is_err());
    }
    #[test]
    fn labels_stay_local_until_approval_and_do_not_affect_legacy_peers() {
        let (tx, rx) = mpsc::sync_channel(2);
        let mut d = Devices {
            tx: Some(tx),
            ..Default::default()
        };
        d.identity.editor = TextEdit::new("  Редактор  ");
        d.rename();
        d.event(Event::Ready { names: true });
        d.event(Event::Name("Early".into()));
        assert!(!d.ready && d.remote.is_empty() && rx.try_recv().is_err());
        d.approved = true;
        d.event(Event::Ready { names: false });
        d.rename();
        assert!(d.ready && rx.try_recv().is_err());
        d.end();
        assert_eq!(d.identity.name, "Редактор");
        assert_eq!(Identity::from_prefs(d.identity.prefs).name, "Редактор");
    }

    #[test]
    fn invalid_or_late_names_cannot_override_remote_label_or_imports() {
        let mut d = Devices {
            approved: true,
            ready: true,
            names: true,
            incoming: vec![Chat::default()],
            ..Default::default()
        };
        d.event(Event::Name("Desk".into()));
        for name in ["", "foo\nbar", "\u{202e}malformed", "   ", &"x".repeat(41)] {
            d.event(Event::Name(name.into()));
        }
        assert_eq!(d.remote, "Desk");
        assert_eq!(d.incoming.len(), 1);
        d.event(Event::Closed);
        d.event(Event::Name("Late".into()));
        assert!(d.remote.is_empty() && d.incoming.len() == 1);
    }
    #[test]
    fn archived_turns_are_inert_and_reviewed_on_mobile() {
        let mut rt = app().headless_runtime((360., 740.), rune::Env::default());
        let chat = Chat {
            project: "shared".into(),
            draft: "SECRET".into(),
            instructions: "SECRET".into(),
            authors: vec!["SECRET".into()],
            messages: vec![
                Message {
                    role: "user".into(),
                    content: "test".into(),
                },
                Message {
                    role: "assistant".into(),
                    content: "reply".into(),
                },
            ],
            ..Default::default()
        };
        let bytes = encode(&[chat]).unwrap();
        assert!(!String::from_utf8_lossy(&bytes).contains("SECRET"));
        rt.state.devices.open = true;
        rt.state.devices.event(Event::Received(bytes.clone()));
        rt.frame(0.);
        assert!(rt.find("save-device-name").is_some());
        assert!(rt.find("accept-import").is_some());
        assert_eq!(rt.state.chats.len(), 1);
        rt.state.accept_import();
        rt.state.devices.event(Event::Received(bytes.clone()));
        rt.state.accept_import();
        assert_eq!(rt.state.chats.len(), 2);
        assert_eq!(rt.state.chats[1].project, "shared");
        let raw = String::from_utf8(bytes)
            .unwrap()
            .replace("assistant", "system");
        assert!(decode(raw.as_bytes()).is_err());
    }
}
