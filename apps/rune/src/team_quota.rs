use super::super::budget::{Admission, Failure, Gate};
use super::super::usage::Reply;
use super::{Message, Pinned, Provider, Route};
use std::cell::Cell;

// Slot numbers must match Offer::route, including gaps from unapproved pins.
pub(super) struct Chain {
    routes: Vec<(usize, Route, String)>,
    selected: Cell<usize>,
    pub(super) lane: String,
    gate: Gate,
}

pub(crate) fn failure(error: &str) -> Option<Failure> {
    match error {
        "Provider returned HTTP 402" => Some(Failure::Balance),
        "Provider returned HTTP 429" | "Subscription quota exhausted." => Some(Failure::Quota(300)),
        "Provider connection unavailable."
        | "Provider returned HTTP 503"
        | "Provider returned HTTP 502" => Some(Failure::Transient),
        other => other
            .strip_prefix("Provider returned HTTP 429 retry ")?
            .parse()
            .ok()
            .map(Failure::Quota),
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn pressure(status: &serde_json::Value, model: &str, now: u64) -> (f64, u64) {
    let other = status["additional"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|group| {
            !model.is_empty()
                && group["name"]
                    .as_str()
                    .is_some_and(|s| s.eq_ignore_ascii_case(model))
        });
    std::iter::once(status)
        .chain(other)
        .flat_map(|group| [&group["primary"], &group["secondary"]])
        .filter(|window| {
            window["resetsAt"]
                .as_u64()
                .is_none_or(|t| t == 0 || t > now)
        })
        .filter_map(|window| {
            let used = window["usedPercent"].as_f64()?;
            if !(0.0..=100.0).contains(&used) {
                return None;
            }
            let delay = if used >= 100. {
                window["resetsAt"]
                    .as_u64()
                    .filter(|t| *t > now)
                    .map_or(300, |t| t - now)
            } else {
                0
            };
            Some((used, delay))
        })
        .fold((0f64, 0), |(used, secs), (n, t)| (used.max(n), secs.max(t)))
}

fn quota(route: &Route) -> (f64, u64) {
    #[cfg(not(target_arch = "wasm32"))]
    if route.provider != Provider::Api && !route.profile.starts_with('@') {
        let key = if route.provider == Provider::Copilot {
            "copilot-status"
        } else if route.provider == Provider::Codex {
            "status"
        } else {
            "agy-status"
        };
        if let Ok(value) = super::super::accounts::host::call(key, &route.profile) {
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs();
            return pressure(&value["result"], &route.model, now);
        }
    }
    let _ = route;
    (0., 0)
}

impl Chain {
    pub(super) fn new(lead: &Route, pins: &Pinned) -> Self {
        let mut routes = vec![(0, lead.clone(), String::new())];
        for (i, (pin, name)) in pins.members.iter().enumerate() {
            if !pin.backup
                || routes.iter().any(|(_, r, _)| {
                    r.provider == pin.provider
                        && r.model == pin.model
                        && if pin.provider == Provider::Api {
                            r.base == pin.base
                        } else {
                            r.profile == pin.profile
                        }
                })
            {
                continue;
            }
            routes.push((i + 2, pins.route(i), name.clone()));
        }
        routes[1..]
            .sort_by_key(|(slot, _, _)| std::cmp::Reverse(pins.members[*slot - 2].0.priority));
        Self {
            routes,
            selected: Cell::new(0),
            lane: "Lead".into(),
            gate: pins.gate.clone(),
        }
    }
    pub(super) fn primary(&self) -> &Route {
        &self.routes[0].1
    }
    pub(super) fn successor(&self) -> Option<(usize, Route, String)> {
        let i = self.selected.get();
        (i > 0).then(|| self.routes[i].clone())
    }
    pub(super) async fn invoke(&self, messages: &[Message]) -> Result<Reply, String> {
        self.invoke_with(messages, quota).await
    }
    async fn invoke_with(
        &self,
        messages: &[Message],
        read_quota: impl Fn(&Route) -> (f64, u64),
    ) -> Result<Reply, String> {
        let mut pressures = vec![None; self.routes.len()];
        loop {
            let mut wait = u64::MAX;
            let mut blocked = false;
            #[cfg(not(target_arch = "wasm32"))]
            let mut disconnected = false;
            // Prefer healthy routes, then spend the remaining allowance in
            // priority order if all other approved routes are unavailable.
            let mut candidates = 0..self.routes.len();
            let mut deferred = std::collections::VecDeque::new();
            while let Some((index, last_resort)) = candidates
                .next()
                .map(|i| (i, false))
                .or_else(|| deferred.pop_front().map(|i| (i, true)))
            {
                let route = &self.routes[index].1;
                if self.gate.cancelled() {
                    return Err("Quota wait cancelled.".into());
                }
                #[cfg(not(target_arch = "wasm32"))]
                if route.profile.starts_with('@')
                    && !route.peer.as_ref().is_some_and(|p| p.connected())
                {
                    disconnected = true;
                    continue;
                }
                if let Some(ms) = self.gate.cooldown(route) {
                    wait = wait.min(ms);
                    blocked = true;
                    pressures[index] = None;
                    continue;
                }
                let (used, reset) = *pressures[index].get_or_insert_with(|| read_quota(route));
                if used >= 100. {
                    let reset = reset.max(1);
                    self.gate.failed(route, Failure::Quota(reset));
                    pressures[index] = None;
                    blocked = true;
                    wait = wait.min(reset.saturating_mul(1000));
                    continue;
                }
                if used >= 98. && !last_resort {
                    deferred.push_back(index);
                    continue;
                }
                let mut copy;
                let note = self.gate.dispatch_note(&self.lane, self.primary(), route);
                let outgoing = if used >= 95. || !note.is_empty() {
                    copy = messages.to_vec();
                    if let Some(system) = copy.first_mut().filter(|m| m.role == "system") {
                        system.content.push_str(&note);
                        if used >= 95. {
                            system.content.push_str("\nQuota nearly exhausted. Finish this step concisely. Preserve verified progress and pending work for the successor in the requested output format.");
                        }
                    }
                    &copy[..]
                } else {
                    messages
                };
                if self.gate.cancelled() {
                    return Err("Quota wait cancelled.".into());
                }
                let ticket = match self.gate.reserve(route, outgoing) {
                    Admission::Start(ticket) => ticket,
                    Admission::Wait(ms) => {
                        wait = wait.min(ms);
                        blocked = true;
                        continue;
                    }
                    Admission::Oversize => continue,
                };
                self.selected.set(index);
                self.gate.transfer(&self.lane, self.primary(), route);
                let result = route.invoke(outgoing).await;
                self.gate.settle(ticket, &result);
                if let Err(e) = &result
                    && let Some(reason) = failure(e)
                {
                    self.gate.failed(route, reason);
                    pressures[index] = None;
                    wait = wait.min(self.gate.cooldown(route).unwrap_or(1));
                    blocked = true;
                    continue;
                }
                if result.is_ok() {
                    self.gate.succeeded(route)
                }
                return result;
            }
            if !blocked {
                #[cfg(not(target_arch = "wasm32"))]
                if disconnected {
                    return Err("Shared model disconnected. Select a live grant in Devices.".into());
                }
                return Err("Estimated input exceeds the entire configured token window. Raise its limit or reduce context.".into());
            }
            self.gate.wait(&self.lane, wait).await;
        }
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::super::Pin;
    use super::*;
    use serde_json::json;

    #[test]
    fn excludes_other_models_expired_windows_and_ambiguous_failures() {
        let status = json!({"primary":{"usedPercent":100,"resetsAt":400},
        "secondary":{"usedPercent":95},"additional":[{"name":"m","primary":{"usedPercent":98}}]});
        assert_eq!(pressure(&status, "other", 400), (95., 0));
        assert_eq!(pressure(&status, "M", 400), (98., 0));
        assert_eq!(pressure(&status, "M", 399), (100., 1));
        assert_eq!(pressure(&status, "other", 399), (100., 1));
        assert_eq!(
            failure("Subscription quota exhausted."),
            Some(Failure::Quota(300))
        );
        assert_eq!(
            failure("Provider returned HTTP 429 retry 48"),
            Some(Failure::Quota(48))
        );
        assert_eq!(
            failure("Provider returned HTTP 503"),
            Some(Failure::Transient)
        );
        assert_eq!(
            failure("Provider returned HTTP 402"),
            Some(Failure::Balance)
        );
        assert_eq!(failure("Provider returned HTTP 403"), None);
        assert_eq!(failure("Check your endpoint and connection."), None);
    }

    #[test]
    fn revoked_shared_route_does_not_wait_for_balance() {
        let route = Route {
            provider: Provider::PeerApi,
            profile: "@expired".into(),
            peer: None,
            model: "remote".into(),
            effort: String::new(),
            api_key: String::new(),
            base: String::new(),
        };
        let chain = Chain::new(&route, &Pinned::default());
        chain.gate.failed(&route, Failure::Balance);
        let error = crate::library_net::blocking(chain.invoke(&[]))
            .err()
            .unwrap();
        assert!(error.contains("disconnected"));
    }

    #[test]
    fn prefers_healthy_approved_backup_then_restores_owner_when_eligible() {
        use std::{
            io::{BufRead, BufReader, Read, Write},
            net::TcpListener,
        };
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/v1", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for (model, status) in [
                ("backup", 200),
                ("lead", 200),
                ("backup", 402),
                ("lead", 200),
                ("lead", 402),
                ("backup", 200),
                ("backup", 200),
                ("backup", 200),
                ("lead", 200),
            ] {
                let (mut stream, _) = listener.accept().unwrap();
                let mut r = BufReader::new(&mut stream);
                let mut len = 0;
                for line in r.by_ref().lines() {
                    let line = line.unwrap().to_ascii_lowercase();
                    if line.is_empty() {
                        break;
                    }
                    if let Some(n) = line.strip_prefix("content-length: ") {
                        len = n.parse().unwrap();
                    }
                }
                let mut bytes = vec![0; len];
                r.read_exact(&mut bytes).unwrap();
                let data: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
                assert_eq!(data["model"], model);
                assert_eq!(data["messages"][0]["content"], "task");
                let payload = json!({"choices":[{"message":{"content":"done"}}]}).to_string();
                write!(stream,"HTTP/1.1 {status} response\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",payload.len()).unwrap();
            }
        });
        let lead = Pin {
            priority: 0,
            provider: Provider::Api,
            profile: String::new(),
            base,
            effort: String::new(),
            model: "lead".into(),
            backup: true,
        };
        let pins = Pinned {
            #[cfg(not(target_arch = "wasm32"))]
            peers: Default::default(),
            members: vec![
                (lead.clone(), String::new()),
                (
                    Pin {
                        backup: false,
                        model: "disabled".into(),
                        ..lead.clone()
                    },
                    String::new(),
                ),
                (
                    Pin {
                        model: "backup".into(),
                        ..lead.clone()
                    },
                    "replacement".into(),
                ),
            ],
            keys: Default::default(),
            gate: Default::default(),
        };
        let mut order = pins.clone();
        order.members.push((
            Pin {
                model: "urgent".into(),
                priority: 80,
                ..lead.clone()
            },
            "urgent".into(),
        ));
        let ranked = Chain::new(&lead.route(""), &order);
        assert_eq!(
            ranked.routes.iter().map(|x| x.0).collect::<Vec<_>>(),
            vec![0, 5, 4]
        );
        let chain = Chain::new(&lead.route(""), &pins);
        let messages = [Message {
            role: "user".into(),
            content: "task".into(),
        }];
        let simulate = |backup| {
            super::super::super::library_net::blocking(chain.invoke_with(&messages, |r| {
                if r.model == "lead" {
                    (98., 0)
                } else {
                    (backup, 0)
                }
            }))
            .unwrap()
        };
        // Healthy backup takes over. If both are near the limit the original
        // owner is still usable. Neither gets a fake cooldown at 98%.
        assert_eq!(simulate(12.).text, "done");
        assert_eq!(chain.successor().unwrap().0, 4);
        assert_eq!(simulate(99.).text, "done");
        assert!(chain.successor().is_none());
        // An unexpected payment error must still permit a 98% owner.
        assert_eq!(simulate(10.).text, "done");
        assert!(chain.successor().is_none());
        assert!(chain.gate.cooldown(&pins.route(2)).is_some());
        let mut pins = pins;
        pins.gate = Gate::default();
        let chain = Chain::new(&lead.route(""), &pins);
        for _ in 0..2 {
            assert_eq!(
                super::super::super::library_net::blocking(chain.invoke(&messages))
                    .unwrap()
                    .text,
                "done"
            );
            assert_eq!(chain.successor().unwrap().0, 4);
        }
        // A local limit skips the lead before opening a socket, then a solo
        // request waits for that window and sends exactly once.
        let mut rt = crate::app().headless_runtime((390., 840.), rune::Env::default());
        let s = &mut rt.state;
        s.provider = Provider::Api;
        s.endpoint = lead.base.clone();
        s.model = crate::TextEdit::new("lead");
        s.edit_budget(true, 0);
        s.budget_editor.requests = crate::TextEdit::new("1");
        s.save_budget();
        pins.gate = Gate::new(s, 0);
        let start = std::time::Instant::now();
        assert!(matches!(
            pins.gate.reserve(&lead.route(""), &messages),
            Admission::Start(_)
        ));
        let backup = Chain::new(&lead.route(""), &pins);
        super::super::super::library_net::blocking(backup.invoke(&messages)).unwrap();
        assert_eq!(backup.successor().unwrap().0, 4);
        // No new chain is needed for priority handback. Once the replacement
        // is blocked the chain waits locally and returns to its original lead.
        pins.gate.failed(&pins.route(2), Failure::Balance);
        let solo = backup;
        super::super::super::library_net::blocking(solo.invoke(&messages)).unwrap();
        assert!(solo.successor().is_none());
        assert!(start.elapsed().as_millis() >= 990);
        solo.gate.stop();
        assert_eq!(
            super::super::super::library_net::blocking(solo.invoke(&messages))
                .err()
                .unwrap(),
            "Quota wait cancelled."
        );
        server.join().unwrap();
    }
}
