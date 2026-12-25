//! Session-scoped subscription grants. Only a locally selected text model can
//! be shared. No account identifiers, credentials, CLI routes or files on wire.
use super::*;
use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex, Weak,
        mpsc::{SyncSender, sync_channel},
    },
    time::Duration,
};
pub(super) const TAG: u8 = 5;
const LOST: &str =
    "Model sharing ended. No automatic replay. Review the last request before retrying.";
const BUSY: &str = "Paired computer busy. No request sent.";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
enum Packet {
    Offer {
        grant: String,
        provider: Provider,
        model: String,
        effort: String,
    },
    End {
        grant: String,
    },
    Ask {
        grant: String,
        n: u64,
        messages: Vec<Message>,
    },
    Answer {
        grant: String,
        n: u64,
        reply: Answer,
    },
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
enum Answer {
    Text {
        body: String,
        usage: serde_json::Value,
    },
    Exhausted,
    Balance,
    Throttled(u64),
    Transient,
    Failed,
    Limited,
    Unavailable,
}
impl Answer {
    fn error(e: &str) -> Self {
        use budget::Failure;
        if e == "Subscription quota exhausted." {
            return Self::Exhausted;
        }
        match team::quota::failure(e) {
            Some(Failure::Balance) => Self::Balance,
            Some(Failure::Quota(n)) => Self::Throttled(n),
            Some(Failure::Transient) => Self::Transient,
            None => Self::Failed,
        }
    }
}
// A short visual reference shared by both screens, never an authorization token.
fn reference(id: &str) -> String {
    use sha2::{Digest, Sha256};
    let [a, b, c, ..]: [u8; 32] = Sha256::digest(id.as_bytes()).into();
    format!("{a:02x}{b:02x}{c:02x}")
}
fn nonce() -> Option<String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).ok()?;
    Some(format!("{:032x}", u128::from_be_bytes(bytes)))
}
fn allowed(p: Provider, model: &str, effort: &str) -> bool {
    p != Provider::Api
        && model.len() <= 120
        && model
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
        && model
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._:/+-".contains(&b))
        && (effort.is_empty()
            || p == Provider::Codex
                && matches!(
                    effort,
                    "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"
                ))
}
fn packet(p: &Packet) -> Option<Command> {
    let body = serde_json::to_vec(p).ok()?;
    (body.len() < MAX).then_some(Command::Model(body))
}
fn valid_input(messages: &[Message]) -> bool {
    !messages.is_empty()
        && messages
            .iter()
            .all(|m| matches!(m.role.as_str(), "system" | "assistant" | "user"))
        && serde_json::to_vec(messages).is_ok_and(|v| v.len() <= 524288)
}
#[derive(Default)]
struct Queue {
    last: u64,
    pending: HashMap<u64, SyncSender<Answer>>,
}
struct Link {
    tx: SyncSender<Command>,
    grant: String,
    local: String,
    provider: Provider,
    model: String,
    effort: String,
    queue: Mutex<Queue>,
}
#[derive(Clone)]
pub(crate) struct Client(Weak<Link>);
impl PartialEq for Client {
    fn eq(&self, b: &Self) -> bool {
        Weak::ptr_eq(&self.0, &b.0)
    }
}
impl Client {
    pub(crate) fn connected(&self) -> bool {
        self.0.upgrade().is_some()
    }
    pub(crate) fn call(
        &self,
        route: &team::Route,
        messages: &[Message],
    ) -> Result<usage::Reply, String> {
        if !valid_input(messages) {
            return Err(
                "Shared text request exceeds the subscription limit or has invalid roles.".into(),
            );
        }
        let (tx, rx) = sync_channel(1);
        let (n, model) = {
            let link = self.0.upgrade().ok_or(LOST)?;
            if link.provider != route.provider
                || link.local != route.profile
                || (!route.model.is_empty()
                    && (route.model != link.model || route.effort != link.effort))
            {
                return Err("The selected model does not match the sharing grant.".into());
            }
            // Serialize ticket allocation with enqueue. Workers may finish out of order.
            let mut q = link.queue.lock().map_err(|_| LOST)?;
            let n = q.last.checked_add(1).ok_or(LOST)?;
            let msg = Packet::Ask {
                grant: link.grant.clone(),
                n,
                messages: messages.to_owned(),
            };
            link.tx
                .try_send(packet(&msg).ok_or(BUSY)?)
                .map_err(|_| BUSY)?;
            q.last = n;
            q.pending.insert(n, tx);
            (n, link.model.clone())
        };
        match rx.recv_timeout(Duration::from_secs(210)){
            Ok(Answer::Text{body,usage}) if !body.is_empty() => Ok(usage::Reply::read(&body,&serde_json::json!({"usage":usage}),messages,&model)),
            Ok(Answer::Exhausted)=>Err("Subscription quota exhausted.".into()),
            Ok(Answer::Balance)=>Err("Provider returned HTTP 402".into()),
            Ok(Answer::Throttled(n))=>Err(format!("Provider returned HTTP 429 retry {}", n.max(1))),
            Ok(Answer::Transient)=>Err("Provider connection unavailable.".into()),
            Ok(Answer::Limited)=>Err("Paired computer declined this request under its local limits.".into()),
            Ok(Answer::Unavailable)=>Err(LOST.into()),
            Ok(_)=>Err("The shared model did not return a response. Check the account on the paired computer.".into()),
            Err(_)=>{
                if let Some(link)=self.0.upgrade() && let Ok(mut q)=link.queue.lock(){q.pending.remove(&n);}
                Err(LOST.into())
            }
        }
    }
}
struct Grant {
    id: String,
    // Host-only binding. The client can never choose the URL or set headers.
    api: Option<(String, [u8; 32])>,
    provider: Provider,
    profile: String,
    model: String,
    effort: String,
    last: u64,
    running: usize,
}
#[derive(Default)]
pub(crate) struct Panel {
    pub(super) supported: bool,
    offered: Vec<Grant>,
    received: Vec<Arc<Link>>,
}
impl Panel {
    pub(super) fn clear(&mut self) {
        self.offered.clear();
        self.received.clear();
    }
    pub(crate) fn selection(&self, provider: Provider, profile: &str) -> Option<(String, String)> {
        self.received
            .iter()
            .find(|l| l.provider == provider && l.local == profile)
            .map(|l| (l.model.clone(), l.effort.clone()))
    }
    pub(crate) fn client(&self, profile: &str) -> Option<Client> {
        self.received
            .iter()
            .find(|l| l.local == profile)
            .map(|l| Client(Arc::downgrade(l)))
    }
    fn answer(&self, grant: &str, n: u64, reply: Answer) {
        if let Some(l) = self.received.iter().find(|l| l.grant == grant)
            && let Ok(mut q) = l.queue.lock()
            && let Some(waiter) = q.pending.remove(&n)
        {
            let _ = waiter.try_send(reply);
        }
    }
}
impl State {
    fn offer_model(&mut self) {
        if !cfg!(any(
            target_os = "windows",
            target_os = "macos",
            target_os = "linux"
        )) || self.accounts.pending
            || !self.devices.paired()
            || !self.devices.loans.supported
        {
            return;
        }
        let provider = if self.provider == Provider::Api {
            Provider::PeerApi
        } else {
            self.provider
        };
        let api = if self.provider == Provider::Api {
            use sha2::{Digest, Sha256};
            if api::validate(&self.endpoint).is_err() {
                return;
            }
            Some((
                self.endpoint.clone(),
                Sha256::digest(self.api.key(&self.endpoint)).into(),
            ))
        } else if self.provider == Provider::PeerApi {
            return;
        } else {
            None
        };
        let model = self.model.text.trim().to_owned();
        let profile = if self.provider == Provider::Api {
            String::new()
        } else {
            self.accounts.id(provider)
        };
        let effort = if provider == Provider::Codex {
            self.catalog.effort.clone()
        } else {
            String::new()
        };
        if !accounts::valid(&profile)
            || !allowed(provider, &model, &effort)
            || self.devices.loans.offered.iter().any(|g| {
                g.provider == provider
                    && g.api == api
                    && g.profile == profile
                    && g.model == model
                    && g.effort == effort
            })
        {
            return;
        }
        let id = loop {
            let Some(key) = nonce() else { return };
            let tag = reference(&key);
            if !self
                .devices
                .loans
                .offered
                .iter()
                .any(|g| reference(&g.id) == tag)
            {
                break key;
            }
        };
        let offer = Packet::Offer {
            grant: id.clone(),
            provider,
            model: model.clone(),
            effort: effort.clone(),
        };
        if let Some(cmd) = packet(&offer)
            && self.devices.enqueue(cmd)
        {
            self.devices.loans.offered.push(Grant {
                id,
                api,
                provider,
                profile,
                model,
                effort,
                last: 0,
                running: 0,
            });
        }
    }
    pub(crate) fn revoke_profile(&mut self, provider: Provider, profile: &str) {
        let ids: Vec<_> = self
            .devices
            .loans
            .offered
            .iter()
            .filter(|g| g.provider == provider && g.profile == profile)
            .map(|g| g.id.clone())
            .collect();
        for id in ids {
            self.revoke_model(&id)
        }
    }
    fn revoke_model(&mut self, id: &str) {
        self.devices.loans.offered.retain(|g| g.id != id);
        if let Some(cmd) = packet(&Packet::End { grant: id.into() })
            && !self.devices.enqueue(cmd)
        {
            self.devices.end()
        }
    }
    fn reply_model(&mut self, grant: String, n: u64, reply: Answer) {
        let cmd = packet(&Packet::Answer {
            grant: grant.clone(),
            n,
            reply,
        })
        .or_else(|| {
            packet(&Packet::Answer {
                grant,
                n,
                reply: Answer::Failed,
            })
        });
        if let Some(cmd) = cmd
            && !self.devices.enqueue(cmd)
        {
            self.devices.end()
        }
    }
    pub(super) fn receive_model(&mut self, data: &[u8]) {
        if !self.devices.paired() || !self.devices.loans.supported || data.len() >= MAX {
            return;
        }
        let Ok(p) = serde_json::from_slice::<Packet>(data) else {
            return;
        };
        match p {
            Packet::Offer {
                grant,
                provider,
                model,
                effort,
            } => {
                if grant.len() != 32
                    || !grant.bytes().all(|b| b.is_ascii_hexdigit())
                    || !allowed(provider, &model, &effort)
                    || self.devices.loans.received.iter().any(|l| l.grant == grant)
                {
                    return;
                }
                let (Some(tx), Some(key)) = (self.devices.tx.clone(), nonce()) else {
                    return;
                };
                self.devices.loans.received.push(Arc::new(Link {
                    tx,
                    local: format!("@{}{key}", reference(&grant)),
                    grant,
                    provider,
                    model,
                    effort,
                    queue: Mutex::default(),
                }));
                self.devices.status =
                    "Shared model available. Select it here to send chat context.".into()
            }
            Packet::End { grant } => self.devices.loans.received.retain(|l| l.grant != grant),
            Packet::Answer { grant, n, reply } => self.devices.loans.answer(&grant, n, reply),
            Packet::Ask { grant, n, messages } => {
                if grant.len() != 32 {
                    return;
                }
                let Some(g) = self
                    .devices
                    .loans
                    .offered
                    .iter_mut()
                    .find(|g| g.id == grant)
                else {
                    self.reply_model(grant, n, Answer::Unavailable);
                    return;
                };
                if n <= g.last {
                    return;
                }
                g.last = n;
                if !valid_input(&messages)
                    || g.running >= std::thread::available_parallelism().map_or(1, usize::from)
                {
                    self.reply_model(grant, n, Answer::Limited);
                    return;
                }
                let api = if let Some((base, digest)) = &g.api {
                    use sha2::{Digest, Sha256};
                    let key = self.api.key(base);
                    if !((self.endpoint == *base || self.api.retained(base))
                        && <[u8; 32]>::from(Sha256::digest(&key)) == *digest)
                    {
                        self.revoke_model(&grant);
                        return;
                    }
                    Some((base.clone(), key))
                } else {
                    None
                };
                g.running += 1;
                let (provider, profile, model, effort) = (
                    g.provider,
                    g.profile.clone(),
                    g.model.clone(),
                    g.effort.clone(),
                );
                let account = if let Some((base, _)) = &api {
                    State::account_key(base, Provider::Api, "")
                } else {
                    State::account_key("", provider, &profile)
                };
                let budgets = self.budgets.clone();
                let handle = self.handle.clone();
                std::thread::spawn(move || {
                    let mut started = false;
                    let out = budgets.interactive(&account, &model, &messages, || {
                        started = true;
                        if let Some((base, key)) = api {
                            complete(&base, &key, &model, &messages)
                        } else {
                            subscription(provider, &profile, &model, &messages, &effort)
                        }
                    });
                    let answer = match out {
                        Ok(r) => Answer::Text {
                            usage: r.shared_counts(),
                            body: r.text,
                        },
                        Err(_) if !started => Answer::Limited,
                        Err(e) => Answer::error(&e),
                    };
                    handle.update(move |s, _| {
                        s.save();
                        if let Some(g) = s.devices.loans.offered.iter_mut().find(|g| g.id == grant)
                        {
                            g.running -= 1;
                            s.reply_model(grant, n, answer)
                        }
                    });
                });
            }
        }
    }
    fn use_shared(&mut self, id: &str) {
        if !self.devices.paired() || self.accounts.pending {
            return;
        }
        let Some(link) = self
            .devices
            .loans
            .received
            .iter()
            .find(|l| l.local == id)
            .cloned()
        else {
            return;
        };
        self.provider = link.provider;
        self.accounts.available.clear();
        self.accounts.notice.clear();
        self.select_profile(id.to_owned());
        self.catalog.effort = link.effort.clone();
        self.model = TextEdit::new(&link.model);
        self.devices.open = false;
        self.save()
    }
}
pub(crate) fn choices(s: &State, p: Option<Provider>) -> El {
    let mut body = col().w_full().gap(6.);
    for l in &s.devices.loans.received {
        if p.is_some_and(|p| p != l.provider) {
            continue;
        }
        let id = l.local.clone();
        let title = format!(
            "Use #{} · {} · {} {}",
            &id[1..7],
            l.provider.name(),
            l.model,
            l.effort
        );
        body = body.child(button(
            &format!("peer-model-{id}"),
            &title,
            s.provider == l.provider && s.accounts.id(l.provider) == id,
            s.dark,
            move |s| s.use_shared(&id),
        ))
    }
    body
}
fn api_label(base: &str) -> String {
    url::Url::parse(base)
        .ok()
        .and_then(|u| u.host_str().map(str::to_owned))
        .unwrap_or_else(|| "API".into())
}
pub(super) fn view(s: &State) -> El {
    let t = tok::theme(s.dark);
    let note = |v: &str| {
        text(v.to_owned())
            .wrap()
            .font(type_::LABEL)
            .color(t.text_secondary)
    };
    let mut body=col().w_full().gap(7.).child(text("Shared models").font(type_::BODY).color(t.text))
        .child(note("Using a shared model sends text, history and instructions to the paired computer and its provider. Access ends on disconnect."));
    if cfg!(any(
        target_os = "windows",
        target_os = "macos",
        target_os = "linux"
    )) {
        let profile = s.accounts.id(s.provider);
        if !s.accounts.pending
            && s.provider != Provider::PeerApi
            && accounts::valid(&profile)
            && !s.model.text.is_empty()
        {
            body=body.child(note("Sharing lets this peer spend your quota until revoked. Already submitted requests may finish."))
                .child(button("peer-model-offer",&format!("Share {} · {}",if s.provider==Provider::Api {api_label(&s.endpoint)} else {s.accounts.name(s.provider,&profile)},s.model.text),false,s.dark,State::offer_model));
        } else {
            body = body.child(note(
                "Choose a local ChatGPT, Antigravity, Copilot or API model in Settings to share it.",
            ));
        }
    }
    for g in &s.devices.loans.offered {
        let id = g.id.clone();
        body = body.child(button(
            &format!("revoke-{id}"),
            &format!(
                "Stop sharing #{} · {} · {} {} · {} active",
                reference(&id),
                g.api
                    .as_ref()
                    .map(|(base, _)| api_label(base))
                    .unwrap_or_else(|| s.accounts.name(g.provider, &g.profile)),
                g.model,
                g.effort,
                g.running
            ),
            true,
            s.dark,
            move |s| s.revoke_model(&id),
        ))
    }
    body.child(choices(s, None))
}

#[cfg(test)]
mod tests {
    use super::super::tests::{link, next};
    use super::*;
    use std::{sync::mpsc::Receiver, thread, time::Instant};
    fn pair(a: &mut State, b: &mut State) -> (Receiver<Event>, Receiver<Event>) {
        let (left, ar) = link(tls::Start::Listen("127.0.0.1:0".into()));
        let Event::Offer(code) = next(&ar) else {
            panic!()
        };
        let (right, br) = link(tls::Start::Join(code));
        a.devices.tx = Some(left);
        b.devices.tx = Some(right);
        for (s, rx) in [(&mut *a, &ar), (&mut *b, &br)] {
            s.peer_event(next(rx));
            s.peer_event(next(rx));
            assert!(s.devices.loans.supported);
        }
        assert_eq!(a.devices.code, b.devices.code);
        for s in [&mut *a, &mut *b] {
            s.devices.approved = true;
            s.devices.send(Command::Confirm);
        }
        a.peer_event(next(&ar));
        b.peer_event(next(&br));
        for (s, rx) in [(a, &ar), (b, &br)] {
            s.peer_event(next(rx));
            assert!(s.devices.paired());
        }
        (ar, br)
    }
    fn offer(
        a: &mut State,
        b: &mut State,
        rx: &Receiver<Event>,
        p: Provider,
        model: &str,
        profile: &str,
    ) -> team::Route {
        a.provider = p;
        a.select_profile(profile.into());
        a.model = TextEdit::new(model);
        a.offer_model();
        let event = next(rx);
        let Event::Received(ref bytes) = event else {
            panic!()
        };
        assert_eq!(bytes[0], TAG);
        if !profile.is_empty() {
            assert!(!String::from_utf8_lossy(bytes).contains(profile))
        }
        b.peer_event(event);
        let id = b.devices.loans.received.last().unwrap().local.clone();
        let host_grant = &a.devices.loans.offered.last().unwrap().id;
        assert_eq!(&id[1..7], reference(host_grant));
        assert!(!id.contains(host_grant));
        b.use_shared(&id);
        assert_eq!(b.model.text, model);
        b.model = TextEdit::default();
        b.fetch_models();
        assert_eq!(b.model.text, model);
        b.pin_model();
        b.roster(0).route(b.devices.loans.received.len() - 1)
    }
    fn ask(route: team::Route, value: &str) -> thread::JoinHandle<Result<usage::Reply, String>> {
        let content = value.to_owned();
        thread::spawn(move || {
            route.call(&[Message {
                role: "user".into(),
                content,
            }])
        })
    }
    #[test]
    fn paired_profiles_pin_parallel_replies_revoke_and_break_cleanly() {
        let mut a = app().headless_runtime((1024., 780.), rune::Env::default());
        let mut b = app().headless_runtime((375., 800.), rune::Env::default());
        let (a, b) = (&mut a.state, &mut b.state);
        let (ar, br) = pair(a, b);
        let route = offer(
            a,
            b,
            &br,
            Provider::Codex,
            "test-model",
            "local-private-profile",
        );
        let second = offer(
            a,
            b,
            &br,
            Provider::Antigravity,
            "second-model",
            "other-private",
        );
        let mut wrong = route.clone();
        wrong.model = "another-model".into();
        assert!(ask(wrong, "reject").join().unwrap().is_err());
        b.offer_model();
        assert!(b.devices.loans.offered.is_empty());
        let first = ask(route.clone(), "one");
        let other = ask(route.clone(), "two");
        let mut requests = Vec::new();
        for _ in 0..2 {
            let Event::Received(bytes) = next(&ar) else {
                panic!()
            };
            let Packet::Ask { grant, n, messages } = serde_json::from_slice(&bytes[1..]).unwrap()
            else {
                panic!()
            };
            assert_eq!(n, requests.len() as u64 + 1);
            requests.push((grant, n, messages[0].content.clone()));
        }
        for (grant, n, body) in requests.into_iter().rev() {
            a.reply_model(
                grant,
                n,
                Answer::Text {
                    body,
                    usage: serde_json::json!({"input_tokens":7,"output_tokens":3}),
                },
            );
            b.peer_event(next(&br));
        }
        let reply = first.join().unwrap().unwrap();
        assert_eq!(reply.text, "one");
        assert_eq!(reply.tokens(), 10);
        assert_eq!(other.join().unwrap().unwrap().text, "two");
        let outstanding = ask(second.clone(), "stop");
        let _request = next(&ar);
        b.chats[0].helper = Some(Provider::Antigravity);
        assert!(b.allowed_helper(0) == Provider::Antigravity);
        a.revoke_profile(Provider::Antigravity, "other-private");
        a.accounts.pending = true;
        a.offer_model();
        assert_eq!(a.devices.loans.offered.len(), 1);
        b.peer_event(next(&br));
        assert!(b.allowed_helper(0) == Provider::Api);
        assert!(outstanding.join().unwrap().is_err());
        assert!(ask(second, "do not send").join().unwrap().is_err());
        let pending = ask(route.clone(), "interrupted");
        let _request = next(&ar);
        b.peer_event(Event::Interrupted);
        assert!(pending.join().unwrap().is_err());
        assert!(ask(route, "no replay").join().unwrap().is_err());
    }
    #[test]
    fn no_grant_before_verification_or_from_a_legacy_peer() {
        let mut rt = app().headless_runtime((375., 800.), rune::Env::default());
        let state = &mut rt.state;
        let (tx, rx) = sync_channel(8);
        state.devices.tx = Some(tx);
        let g = nonce().unwrap();
        let offer = Packet::Offer {
            grant: g.clone(),
            provider: Provider::Codex,
            model: "test".into(),
            effort: "high".into(),
        };
        let bytes = serde_json::to_vec(&offer).unwrap();
        state.devices.loans.supported = true;
        state.receive_model(&bytes);
        assert!(state.devices.loans.received.is_empty());
        state.devices.approved = true;
        state.devices.ready = true;
        state.devices.loans.supported = false;
        state.receive_model(&bytes);
        assert!(state.devices.loans.received.is_empty());
        state.devices.loans.supported = true;
        let ask = Packet::Ask {
            grant: g,
            n: 1,
            messages: vec![],
        };
        state.receive_model(&serde_json::to_vec(&ask).unwrap());
        let Command::Model(body) = rx.try_recv().unwrap() else {
            panic!()
        };
        assert!(matches!(
            serde_json::from_slice(&body),
            Ok(Packet::Answer {
                reply: Answer::Unavailable,
                ..
            })
        ));
        assert!(!allowed(Provider::Api, "model", ""));
        assert!(!allowed(Provider::Codex, "model\nx", ""));
        assert!(!allowed(Provider::Antigravity, "model", "low"));
        assert!(!valid_input(&[Message {
            role: "user".into(),
            content: "x".repeat(524288)
        }]));
    }
    #[test]
    fn paired_api_and_copilot_grants_are_bound_to_host_settings() {
        let mut a = app().headless_runtime_with_on_ready((960., 720.), rune::Env::default());
        let mut b = app().headless_runtime((375., 800.), rune::Env::default());
        let (ar, br) = pair(&mut a.state, &mut b.state);
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        a.state.endpoint = format!("http://{}/v1", server.local_addr().unwrap());
        let route = offer(
            &mut a.state,
            &mut b.state,
            &br,
            Provider::Api,
            "model-a",
            "",
        );
        assert!(
            route.provider == Provider::PeerApi
                && route.base.is_empty()
                && route.api_key.is_empty()
        );
        let service = thread::spawn(move || {
            use std::io::{BufRead, BufReader, Read, Write};
            let (mut socket, _) = server.accept().unwrap();
            let mut reader = BufReader::new(&socket);
            let mut size = 0;
            let mut header = String::new();
            while reader.read_line(&mut header).unwrap() > 0 {
                if header == "\r\n" {
                    break;
                }
                if header.starts_with("POST ") {
                    assert!(header.starts_with("POST /v1/chat/completions "));
                }
                if let Some(raw) = header.to_lowercase().strip_prefix("content-length:") {
                    size = raw.trim().parse().unwrap()
                }
                assert!(!header.to_lowercase().starts_with("authorization:"));
                header.clear();
            }
            assert!(size > 0);
            let mut body = vec![0; size];
            reader.read_exact(&mut body).unwrap();
            let req: serde_json::Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(req["model"], "model-a");
            assert_eq!(req["messages"][0]["content"], "sample");
            let data = r#"{"choices":[{"message":{"content":"API_OK"}}]}"#;
            write!(socket,"HTTP/1.1 200 OK\r\nContent-Length: {}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{}",data.len(),data).unwrap();
        });
        let output = ask(route.clone(), "sample");
        a.state.peer_event(next(&ar));
        let start = Instant::now();
        loop {
            a.frame(start.elapsed().as_secs_f64());
            if let Ok(reply) = br.recv_timeout(Duration::from_millis(20)) {
                b.state.peer_event(reply);
                break;
            }
            assert!(start.elapsed() < Duration::from_secs(10));
        }
        assert_eq!(output.join().unwrap().unwrap().text, "API_OK");
        service.join().unwrap();
        a.state.endpoint = "https://example.invalid/v1".into();
        let stale = ask(route, "no replay");
        a.state.peer_event(next(&ar));
        b.state.peer_event(next(&br));
        assert!(stale.join().unwrap().is_err());
        assert!(a.state.devices.loans.offered.is_empty());
        let route = offer(
            &mut a.state,
            &mut b.state,
            &br,
            Provider::Copilot,
            "model-b",
            "",
        );
        assert!(route.provider == Provider::Copilot);
        for error in [
            "Provider returned HTTP 402",
            "Provider returned HTTP 429 retry 1200",
            "Provider connection unavailable.",
        ] {
            let output = ask(route.clone(), "recovery");
            let Event::Received(bytes) = next(&ar) else {
                panic!()
            };
            let Packet::Ask { grant, n, .. } = serde_json::from_slice(&bytes[1..]).unwrap() else {
                panic!()
            };
            a.state.reply_model(grant, n, Answer::error(error));
            b.state.peer_event(next(&br));
            assert_eq!(output.join().unwrap().err().as_deref(), Some(error));
        }
        let output = ask(route, "quota");
        let Event::Received(bytes) = next(&ar) else {
            panic!()
        };
        let Packet::Ask { grant, n, .. } = serde_json::from_slice(&bytes[1..]).unwrap() else {
            panic!()
        };
        a.state.reply_model(grant, n, Answer::Exhausted);
        b.state.peer_event(next(&br));
        assert_eq!(
            output.join().unwrap().err().as_deref(),
            Some("Subscription quota exhausted.")
        );
    }
    #[test]
    #[ignore = "Two real subscription calls using signed-in profiles and synthetic prompts over a verified TLS pair"]
    fn live_paired_subscriptions() {
        let mut a = app().headless_runtime_with_on_ready((960., 720.), rune::Env::default());
        let mut b = app().headless_runtime((375., 800.), rune::Env::default());
        let (ar, br) = pair(&mut a.state, &mut b.state);
        let start = Instant::now();
        let mut tasks = vec![];
        let mut routes = vec![];
        for (p, key) in [
            (Provider::Codex, "codex-models"),
            (Provider::Antigravity, "agy-models"),
        ] {
            let data = accounts::host::call(key, "").unwrap();
            let list = data["result"]["models"]
                .as_array()
                .expect("No signed-in model catalog");
            let model = list
                .iter()
                .filter_map(|v| v.as_str())
                .find(|v| allowed(p, v, ""))
                .expect("No text model");
            let route = offer(&mut a.state, &mut b.state, &br, p, model, "");
            routes.push(route);
        }
        for route in routes {
            tasks.push(ask(route, "Reply with exactly PAIR_OK. Do not use tools."));
            a.state.peer_event(next(&ar));
        }
        while !tasks.iter().all(|t| t.is_finished()) {
            assert!(start.elapsed() < Duration::from_secs(230));
            a.frame(start.elapsed().as_secs_f64());
            if let Ok(event) = br.recv_timeout(Duration::from_millis(30)) {
                b.state.peer_event(event)
            }
        }
        for task in tasks {
            assert!(task.join().unwrap().unwrap().text.contains("PAIR_OK"));
        }
    }
    #[test]
    #[ignore = "Manual paired phone test. Requires a fresh invitation and explicit verification of the displayed code."]
    fn live_phone_grant() {
        use std::fs;
        let dir = std::path::PathBuf::from(
            std::env::var_os("MYGENT_PHONE_REVIEW").expect("Manual test only"),
        );
        let mut a = app().headless_runtime_with_on_ready((960., 720.), rune::Env::default());
        let (tx, rx) = link(tls::Start::Join(
            fs::read_to_string(dir.join("invite.txt"))
                .unwrap()
                .trim()
                .to_owned(),
        ));
        a.state.devices.tx = Some(tx);
        a.state.devices.running = true;
        for _ in 0..2 {
            a.state.peer_event(
                rx.recv_timeout(Duration::from_secs(20))
                    .expect("phone handshake"),
            )
        }
        assert!(a.state.devices.loans.supported && !a.state.devices.code.is_empty());
        fs::write(dir.join("compare.txt"), &a.state.devices.code).unwrap();
        let start = Instant::now();
        while !fs::read_to_string(dir.join("verified.txt"))
            .is_ok_and(|v| v.trim() == a.state.devices.code)
        {
            assert!(start.elapsed() < Duration::from_secs(160));
            thread::sleep(Duration::from_millis(100));
        }
        a.state.devices.approved = true;
        a.state.devices.send(Command::Confirm);
        a.state.peer_event(
            rx.recv_timeout(Duration::from_secs(75))
                .expect("Confirm on phone"),
        );
        assert!(a.state.devices.paired());
        let (provider, key) = match std::env::var("MYGENT_PHONE_PROVIDER").as_deref() {
            Ok("antigravity") => (Provider::Antigravity, "agy-models"),
            Ok("codex") => (Provider::Codex, "codex-models"),
            _ => panic!("Specify codex or antigravity for this manual test"),
        };
        let data = accounts::host::call(key, "").unwrap();
        let model = data["result"]["models"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|m| m.as_str())
            .find(|m| allowed(provider, m, ""))
            .unwrap();
        a.state.provider = provider;
        a.state.model = TextEdit::new(model);
        a.state.offer_model();
        assert_eq!(a.state.devices.loans.offered.len(), 1);
        println!("Sharing one model");
        let mut seen = false;
        let start = Instant::now();
        loop {
            assert!(start.elapsed() < Duration::from_secs(300));
            if let Ok(event) = rx.recv_timeout(Duration::from_millis(25)) {
                if let Event::Received(ref bytes) = event
                    && bytes.first() == Some(&TAG)
                {
                    let Packet::Ask { ref messages, .. } =
                        serde_json::from_slice(&bytes[1..]).unwrap()
                    else {
                        panic!()
                    };
                    assert!(
                        !seen
                            && messages
                                .iter()
                                .any(|m| m.role == "user" && m.content.contains("PHONEOK"))
                    );
                    seen = true;
                }
                a.state.peer_event(event);
            }
            a.frame(start.elapsed().as_secs_f64());
            assert!(a.state.devices.paired());
            if seen && a.state.devices.loans.offered[0].running == 0 {
                thread::sleep(Duration::from_secs(3));
                break;
            }
        }
    }
}
