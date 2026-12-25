//! Rolling limits for Rune chat routes. All workers share one ledger per client.
use super::*;
#[path = "recovery.rs"]
mod recovery;
pub(crate) use recovery::{Failure, reset_route, route_status};
use std::collections::VecDeque;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};
const WINDOWS: [(u64, &str); 5] = [
    (1, "1s"),
    (60, "1m"),
    (3600, "1h"),
    (86400, "1d"),
    (604800, "7d"),
];

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(
    inline_js = "export function limitTime(){return Date.now()} export function limitWait(ms){return new Promise(done=>setTimeout(done,ms))}"
)]
extern "C" {
    fn limitTime() -> f64;
    async fn limitWait(ms: u32);
}
fn now() -> u64 {
    #[cfg(target_arch = "wasm32")]
    {
        limitTime() as u64
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64
    }
}

#[derive(Default, Clone, Serialize, Deserialize)]
pub(super) struct Ledger {
    rules: Vec<Rule>,
    #[serde(skip)]
    recovery: std::collections::HashMap<String, recovery::Cooldown>,
    serial: u64,
}
#[derive(Clone, Serialize, Deserialize)]
struct Rule {
    account: String,
    model: Option<String>,
    seconds: u64,
    requests: u64,
    tokens: u64,
    events: VecDeque<Event>,
}
#[derive(Clone, Serialize, Deserialize)]
struct Event {
    at: u64,
    id: u64,
    tokens: u64,
}
impl Rule {
    fn matches(&self, account: &str, model: &str) -> bool {
        self.account == account && self.model.as_ref().is_none_or(|m| m == model)
    }
    fn totals(&self) -> (u64, u64) {
        (
            self.events.len() as u64,
            self.events
                .iter()
                .fold(0u64, |sum, e| sum.saturating_add(e.tokens)),
        )
    }
    fn delay(&mut self, time: u64, input: u64) -> Result<u64, ()> {
        if self.tokens > 0 && input > self.tokens {
            return Err(());
        }
        let span = self.seconds.saturating_mul(1000);
        while self
            .events
            .front()
            .is_some_and(|e| time.saturating_sub(e.at) >= span)
        {
            self.events.pop_front();
        }
        let (mut n, mut used) = self.totals();
        let mut wait = 0;
        for e in &self.events {
            if (self.requests == 0 || n < self.requests)
                && (self.tokens == 0 || used <= self.tokens - input)
            {
                break;
            }
            n -= 1;
            used = used.saturating_sub(e.tokens);
            wait = e.at.saturating_add(span).saturating_sub(time);
        }
        Ok(wait)
    }
}
#[derive(PartialEq, Debug)]
pub(super) enum Admission {
    Start(u64),
    Wait(u64),
    Oversize,
}
impl Ledger {
    fn reserve(&mut self, account: &str, model: &str, time: u64, input: u64) -> Admission {
        let mut wait = 0;
        let mut limited = false;
        for rule in self.rules.iter_mut().filter(|r| r.matches(account, model)) {
            limited = true;
            let Ok(delay) = rule.delay(time, input) else {
                return Admission::Oversize;
            };
            wait = wait.max(delay);
        }
        if wait > 0 {
            return Admission::Wait(wait);
        }
        if !limited {
            return Admission::Start(0);
        }
        self.serial += 1;
        for rule in self.rules.iter_mut().filter(|r| r.matches(account, model)) {
            rule.events.push_back(Event {
                at: time,
                id: self.serial,
                tokens: input,
            });
        }
        Admission::Start(self.serial)
    }
    fn settle(&mut self, id: u64, tokens: u64) {
        if id == 0 {
            return;
        }
        for rule in &mut self.rules {
            if let Some(e) = rule.events.iter_mut().rev().find(|e| e.id == id) {
                e.tokens = tokens
            }
        }
    }
}
#[derive(Default, Clone)]
pub(super) struct Book(Arc<Mutex<Ledger>>);
impl Book {
    pub(super) fn load(data: Ledger) -> Self {
        Self(Arc::new(Mutex::new(data)))
    }
    fn lock(&self) -> std::sync::MutexGuard<'_, Ledger> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
    // Screen and browser approvals cover a single observation and a single recipient.
    // Never queue them or silently move these private inputs to a fallback route.
    #[cfg(not(target_arch = "wasm32"))]
    pub(super) fn interactive(
        &self,
        account: &str,
        model: &str,
        history: &[Message],
        send: impl FnOnce() -> Result<usage::Reply, String>,
    ) -> Result<usage::Reply, String> {
        let reservation = self
            .lock()
            .reserve(account, model, now(), estimate(history));
        let ticket = match reservation {
            Admission::Start(ticket) => ticket,
            Admission::Wait(ms) => {
                return Err(format!(
                    "Local limit reached. Review a fresh preview in {}s. Nothing was shared.",
                    ms.div_ceil(1000)
                ));
            }
            Admission::Oversize => {
                return Err("Text exceeds the local token limit. Nothing was shared.".into());
            }
        };
        let reply = send()?;
        self.lock().settle(ticket, reply.tokens());
        Ok(reply)
    }
    pub(super) fn snapshot(&self) -> Ledger {
        self.lock().clone()
    }
}
#[derive(Default, Clone)]
pub(super) struct Pause {
    stop: Arc<AtomicBool>,
    waiting: Arc<Mutex<std::collections::BTreeMap<String, u64>>>,
    roles: Arc<Mutex<std::collections::BTreeMap<String, (String, String)>>>,
}
fn waiting_label(until: u64, time: u64) -> String {
    if until == u64::MAX {
        "Waiting for balance".into()
    } else {
        format!("Waiting · {}s", until.saturating_sub(time).div_ceil(1000))
    }
}
impl Pause {
    fn waits(&self) -> std::sync::MutexGuard<'_, std::collections::BTreeMap<String, u64>> {
        self.waiting.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub(crate) fn waiting_label(&self, lane: &str) -> Option<String> {
        self.waits()
            .get(lane)
            .map(|&until| waiting_label(until, now()))
    }
    fn next_wait(&self) -> Option<(usize, u64)> {
        let waits = self.waits();
        Some((waits.len(), *waits.values().min()?))
    }
    pub(crate) fn running_label(&self, lane: &str) -> Option<String> {
        self.roles
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(lane)
            .map(|(_, name)| name.clone())
    }
    pub(super) fn same_turn(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.stop, &other.stop)
    }
    pub(super) fn cancel(&self) {
        self.stop.store(true, Ordering::Release)
    }
}
#[derive(Clone, Default)]
pub(super) struct Gate {
    book: Book,
    pause: Pause,
    chat: usize,
    handle: Option<AppHandle<State>>,
}
fn estimate(m: &[Message]) -> u64 {
    m.iter()
        .map(|a| a.content.chars().count().div_ceil(3) as u64)
        .sum()
}
impl Gate {
    pub(super) fn new(s: &State, i: usize) -> Self {
        Self {
            chat: i,
            book: s.budgets.clone(),
            pause: s.chats[i].pause.clone(),
            handle: Some(s.handle.clone()),
        }
    }
    pub(super) fn stop(&self) {
        self.pause.cancel()
    }
    pub(super) fn cancelled(&self) -> bool {
        self.pause.stop.load(Ordering::Acquire)
    }
    pub(super) fn reserve(&self, r: &team::Route, m: &[Message]) -> Admission {
        let mut ledger = self.book.lock();
        if ledger.rules.is_empty() {
            return Admission::Start(0);
        }
        let account = State::account_key(&r.base, r.provider, &r.profile);
        ledger.reserve(&account, &r.model, now(), estimate(m))
    }
    pub(super) fn settle(&self, id: u64, result: &Result<usage::Reply, String>) {
        if let Ok(reply) = result {
            self.book.lock().settle(id, reply.tokens())
        }
    }
    pub(super) async fn wait(&self, lane: &str, delay: u64) {
        let until = now().saturating_add(delay);
        self.pause.waits().insert(lane.to_owned(), until);
        if let Some(h) = &self.handle {
            h.update(|_, _| {});
        }
        let ms = delay.min(1000) as u32;
        #[cfg(target_arch = "wasm32")]
        limitWait(ms).await;
        #[cfg(not(target_arch = "wasm32"))]
        std::thread::sleep(std::time::Duration::from_millis(ms.into()));
        self.pause.waits().remove(lane);
        if let Some(h) = &self.handle {
            h.update(|_, _| {});
        }
    }
}
#[derive(Default)]
pub(super) struct Editor {
    scope: Option<(String, Option<String>)>,
    window: usize,
    pub(super) requests: TextEdit,
    tokens: TextEdit,
    error: String,
}
fn selected(s: &State) -> String {
    State::account_key(&s.endpoint, s.provider, &s.accounts.id(s.provider))
}
impl State {
    pub(super) fn save_budget(&mut self) {
        let e = &mut self.budget_editor;
        let Some((account, model)) = e.scope.clone() else {
            return;
        };
        let number = |t: &TextEdit| {
            if t.text.trim().is_empty() {
                Some(0)
            } else {
                t.text.trim().parse::<u64>().ok()
            }
        };
        let (Some(requests), Some(tokens)) = (number(&e.requests), number(&e.tokens)) else {
            e.error = "Use whole non-negative numbers.".into();
            return;
        };
        let seconds = WINDOWS[e.window].0;
        let mut data = self.budgets.lock();
        let idx = data
            .rules
            .iter()
            .position(|r| r.account == account && r.model == model && r.seconds == seconds);
        if requests == 0 && tokens == 0 {
            if let Some(i) = idx {
                data.rules.remove(i);
            }
        } else if let Some(i) = idx {
            data.rules[i].requests = requests;
            data.rules[i].tokens = tokens;
        } else {
            data.rules.push(Rule {
                account,
                model,
                seconds,
                requests,
                tokens,
                events: Default::default(),
            });
        }
        drop(data);
        self.budget_editor = Default::default();
        self.save();
    }
    pub(super) fn edit_budget(&mut self, per_model: bool, window: usize) {
        let account = selected(self);
        let model = per_model.then(|| self.model.text.trim().to_string());
        let ledger = self.budgets.lock();
        let mut e = Editor {
            window,
            ..Default::default()
        };
        if let Some(r) = ledger
            .rules
            .iter()
            .find(|r| r.account == account && r.model == model && r.seconds == WINDOWS[window].0)
        {
            e.requests = TextEdit::new(r.requests.to_string());
            e.tokens = TextEdit::new(r.tokens.to_string());
        }
        e.scope = Some((account, model));
        self.budget_editor = e;
    }
}
pub(super) fn paused(s: &State) -> Option<El> {
    let c = &s.chats[s.active];
    if !c.pending {
        return None;
    }
    let (count, until) = c.pause.next_wait()?;
    let label = waiting_label(until, now());
    Some(button(
        "budget-cancel",
        &format!("{label} · {count} paused · Stop turn"),
        false,
        s.dark,
        State::cancel_turn,
    ))
}
pub(super) fn panel(s: &State) -> El {
    let e = &s.budget_editor;
    let key = selected(s);
    let note = |v: String| {
        text(v)
            .wrap()
            .font(type_::LABEL)
            .color(tok::theme(s.dark).text_secondary)
    };
    let mut out = col().gap(6.).w_full().child(note(
        "Chat limits · shared across chats and workers on this device".into(),
    ));
    let provider = if s.provider == Provider::Api {
        if s.endpoint.is_empty() {
            "On device".into()
        } else {
            s.endpoint.clone()
        }
    } else {
        s.accounts
            .name(s.provider, &s.accounts.id(s.provider))
            .to_string()
    };
    out = out.child(note(format!(
        "{} · {} · {}",
        s.provider.name(),
        provider,
        if s.model.text.trim().is_empty() {
            "Default"
        } else {
            s.model.text.trim()
        }
    )));
    let mut data = s.budgets.lock();
    for r in data
        .rules
        .iter_mut()
        .filter(|r| r.matches(&key, s.model.text.trim()))
    {
        let _ = r.delay(now(), 0);
        let (n, t) = r.totals();
        let remaining = |cap: u64, used: u64| {
            if cap == 0 {
                "∞".into()
            } else {
                cap.saturating_sub(used).to_string()
            }
        };
        let period = WINDOWS
            .iter()
            .find(|p| p.0 == r.seconds)
            .map_or("?", |p| p.1);
        out = out.child(note(format!(
            "{} · {period} remaining · {} requests · {} tokens",
            r.model.as_deref().unwrap_or("Account"),
            remaining(r.requests, n),
            remaining(r.tokens, t)
        )));
    }
    drop(data);
    let scope = e.scope.as_ref().filter(|(account, model)| {
        *account == key && model.as_ref().is_none_or(|m| m == s.model.text.trim())
    });
    let mut modes = row().gap(4.);
    for (id, per_model, label) in [
        ("limit-account", false, "Account"),
        ("limit-model", true, "Model"),
    ] {
        modes = modes.child(button(
            id,
            label,
            scope.is_some_and(|(_, m)| m.is_some() == per_model),
            s.dark,
            move |s| s.edit_budget(per_model, 1),
        ));
    }
    out = out.child(modes);
    let Some((_, model)) = scope else { return out };
    let mut periods = row().gap(3.);
    let per_model = model.is_some();
    for (i, (_, label)) in WINDOWS.iter().enumerate() {
        periods = periods.child(button(
            &format!("limit-period-{i}"),
            label,
            i == e.window,
            s.dark,
            move |s| s.edit_budget(per_model, i),
        ));
    }
    let input = |value: &TextEdit, id: &str, hint: &str| {
        text_input(value, type_::BODY)
            .key(id.to_owned())
            .w_full()
            .h(36.)
            .placeholder(hint.to_owned(), tok::theme(s.dark).text_secondary)
            .color(tok::theme(s.dark).text)
    };
    out=out.child(periods).child(note("Rolling window. Zero means unlimited. Input is estimated before sending and reconciled with total usage after the reply. A single response can exceed the remaining tokens.".into()))
        .child(note("Requests".into())).child(input(&e.requests,"limit-requests","Unlimited").on_edit(|s:&mut State|&mut s.budget_editor.requests))
        .child(note("Input + output tokens".into())).child(input(&e.tokens,"limit-tokens","Unlimited").on_edit(|s:&mut State|&mut s.budget_editor.tokens));
    if !e.error.is_empty() {
        out = out.child(note(e.error.clone()))
    }
    out.child(button(
        "limit-save",
        "Save limits",
        false,
        s.dark,
        State::save_budget,
    ))
    .child(button("limit-close", "Cancel", false, s.dark, |s| {
        s.budget_editor = Default::default()
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn independent_waits_report_earliest_retry_without_losing_balance_pause() {
        let pause = Pause::default();
        let other = pause.clone();
        pause.waits().insert("Lead".into(), u64::MAX);
        other.waits().insert("worker A".into(), 7000);
        pause.waits().insert("worker B".into(), 7000);
        assert_eq!(pause.next_wait(), Some((3, 7000)));
        assert_eq!(waiting_label(7000, 5001), "Waiting · 2s");
        assert_eq!(pause.waiting_label("Lead").unwrap(), "Waiting for balance");
        pause.waits().remove("worker A");
        assert_eq!(other.next_wait(), Some((2, 7000)));
        other.waits().remove("worker B");
        assert_eq!(pause.next_wait(), Some((1, u64::MAX)));
        pause.waits().remove("Lead");
        assert_eq!(other.next_wait(), None);
    }
    fn rule(model: Option<&str>, seconds: u64, requests: u64, tokens: u64) -> Rule {
        Rule {
            account: "a".into(),
            model: model.map(str::to_owned),
            seconds,
            requests,
            tokens,
            events: Default::default(),
        }
    }
    #[test]
    #[cfg(not(target_arch = "wasm32"))]
    fn private_observations_never_run_after_account_or_model_exhaustion() {
        let b = Book::default();
        b.lock().rules.push(rule(None, 60, 0, 10));
        let messages = [Message {
            role: "user".into(),
            content: "go".into(),
        }];
        let _ = b
            .interactive("a", "one", &messages, || {
                Ok(usage::Reply::read(
                    "answer",
                    &serde_json::json!({"usage":{"input_tokens":6,"output_tokens":4}}),
                    &messages,
                    "one",
                ))
            })
            .unwrap();
        let err = b
            .interactive("a", "other", &messages, || {
                panic!("unexpected second observation")
            })
            .err()
            .unwrap();
        assert!(err.contains("Nothing was shared"));
    }
    #[test]
    fn overlapping_account_and_model_windows_reserve_only_once() {
        let mut ledger = Ledger::default();
        ledger.rules = vec![rule(None, 60, 2, 0), rule(Some("m"), 1, 0, 20)];
        assert_eq!(ledger.reserve("a", "m", 0, 7), Admission::Start(1));
        ledger.settle(1, 19);
        assert_eq!(ledger.reserve("a", "m", 100, 2), Admission::Wait(900));
        assert_eq!(ledger.reserve("a", "other", 200, 60), Admission::Start(2));
        assert_eq!(ledger.reserve("a", "m", 500, 2), Admission::Wait(59500));
        assert_eq!(ledger.reserve("b", "m", 600, 100), Admission::Start(0));
        assert_eq!(ledger.reserve("a", "m", 60000, 21), Admission::Oversize);
        assert_eq!(ledger.reserve("a", "m", 60000, 20), Admission::Start(3));
        assert_eq!(ledger.rules[0].events.len(), 2);
    }
    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn independent_workers_share_one_atomic_reservation() {
        let b = Book::default();
        b.lock().rules.push(rule(None, 60, 3, 0));
        let lanes = (0..24)
            .map(|_| {
                let shared = b.clone();
                std::thread::spawn(move || shared.lock().reserve("a", "m", 10, 100))
            })
            .collect::<Vec<_>>();
        let count = lanes
            .into_iter()
            .map(|t| t.join().unwrap())
            .filter(|a| matches!(a, Admission::Start(_)))
            .count();
        assert_eq!(count, 3);
    }
    #[test]
    fn editor_persists_usage_across_sessions_and_preserves_existing_window_on_edit() {
        let mut rt = app().headless_runtime((390., 840.), rune::Env::default());
        let s = &mut rt.state;
        s.provider = Provider::Api;
        s.endpoint = "https://example.test/api".into();
        s.model = TextEdit::new("demo");
        s.edit_budget(true, 4);
        s.budget_editor.requests = TextEdit::new("1");
        s.save_budget();
        let account = selected(s);
        let time = now();
        assert_eq!(
            s.budgets.lock().reserve(&account, "demo", time, 30),
            Admission::Start(1)
        );
        s.edit_budget(true, 4);
        s.budget_editor.tokens = TextEdit::new("25000");
        s.save_budget();
        let mut data = s.store.restore().budgets;
        assert_eq!(
            data.reserve(&account, "demo", time, 30),
            Admission::Wait(604800000)
        );
        s.edit_budget(true, 4);
        s.show_limits = true;
        rt.frame(0.);
        assert!(rt.find("limit-save").is_some());
    }
}
