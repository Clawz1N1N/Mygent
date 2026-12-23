use super::super::budget::{Admission, Gate};
use super::super::usage::Reply;
use super::{Message, Pinned, Provider, Route};
use std::cell::Cell;

// Slot numbers must match Offer::route, including gaps from unapproved pins.
pub(super) struct Chain {
    routes: Vec<(usize, Route, String)>,
    selected: Cell<usize>,
    gate: Gate,
}

fn retryable(error: &str) -> bool {
    matches!(
        error,
        "Provider returned HTTP 402"
            | "Provider returned HTTP 429"
            | "Subscription quota exhausted."
    )
}

#[cfg(not(target_arch = "wasm32"))]
fn pressure(status: &serde_json::Value, model: &str, now: u64) -> f64 {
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
        .filter_map(|window| window["usedPercent"].as_f64())
        .filter(|n| (0.0..=100.0).contains(n))
        .fold(0.0, f64::max)
}

fn quota(route: &Route) -> f64 {
    #[cfg(not(target_arch = "wasm32"))]
    if route.provider != Provider::Api {
        let key = if route.provider == Provider::Codex {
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
    0.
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
        Self {
            routes,
            selected: Cell::new(0),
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
        let first = self.selected.get();
        let mut wait = None::<u64>;
        let mut rejected = std::collections::HashSet::new();
        let mut pressures = vec![None; self.routes.len()];
        loop {
            if self.gate.cancelled() {
                return Err("Quota wait cancelled.".into());
            }
            let index = self.selected.get();
            let route = &self.routes[index].1;
            let next = index + 1 < self.routes.len();
            let used = if next && !rejected.contains(&index) {
                *pressures[index].get_or_insert_with(|| quota(route))
            } else {
                0.
            };
            if rejected.contains(&index) || used >= 98. {
                if next {
                    self.selected.set(index + 1);
                    continue;
                }
                if let Some(ms) = wait.take() {
                    self.gate.wait(ms).await;
                    self.selected.set(first);
                    continue;
                }
                return Err("No available quota backup.".into());
            }
            let mut copy;
            let outgoing = if used >= 95. {
                copy = messages.to_vec();
                if let Some(system) = copy.first_mut().filter(|m| m.role == "system") {
                    system.content.push_str("\nQuota nearly exhausted. Finish this step concisely. Preserve verified progress and pending work for the successor in the requested output format.");
                }
                &copy[..]
            } else {
                messages
            };
            if self.gate.cancelled() {
                return Err("Quota wait cancelled.".into());
            }
            let ticket = match self.gate.reserve(route, outgoing) {
                Admission::Start(id) => id,
                other => {
                    if let Admission::Wait(ms) = other {
                        wait = Some(wait.map_or(ms, |old| old.min(ms)))
                    }
                    if next {
                        self.selected.set(index + 1);
                        continue;
                    }
                    let Some(ms) = wait.take() else {
                        return Err("Estimated input exceeds the entire configured token window. Raise its limit or reduce context.".into());
                    };
                    self.gate.wait(ms).await;
                    self.selected.set(first);
                    continue;
                }
            };
            let result = route.invoke(outgoing).await;
            self.gate.settle(ticket, &result);
            match result {
                Err(error) if retryable(&error) && (next || wait.is_some()) => {
                    rejected.insert(index);
                    if next {
                        self.selected.set(index + 1)
                    } else if let Some(ms) = wait.take() {
                        self.gate.wait(ms).await;
                        self.selected.set(first);
                    }
                }
                result => return result,
            }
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
        assert_eq!(pressure(&status, "other", 400), 95.);
        assert_eq!(pressure(&status, "M", 400), 98.);
        assert_eq!(pressure(&status, "M", 399), 100.);
        assert!(retryable("Subscription quota exhausted."));
        assert!(retryable("Provider returned HTTP 429"));
        assert!(!retryable("Provider returned HTTP 403"));
        assert!(!retryable("Check your endpoint and connection."));
    }

    #[test]
    fn sends_same_task_only_to_approved_backup_and_sticks_with_successor() {
        use std::{
            io::{BufRead, BufReader, Read, Write},
            net::TcpListener,
        };
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/v1", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for (model, status) in [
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
            provider: Provider::Api,
            profile: String::new(),
            base,
            effort: String::new(),
            model: "lead".into(),
            backup: true,
        };
        let pins = Pinned {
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
        let chain = Chain::new(&lead.route(""), &pins);
        let messages = [Message {
            role: "user".into(),
            content: "task".into(),
        }];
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
        let mut pins = pins;
        pins.gate = Gate::new(s, 0);
        let start = std::time::Instant::now();
        assert!(matches!(
            pins.gate.reserve(&lead.route(""), &messages),
            Admission::Start(_)
        ));
        let backup = Chain::new(&lead.route(""), &pins);
        super::super::super::library_net::blocking(backup.invoke(&messages)).unwrap();
        assert_eq!(backup.successor().unwrap().0, 4);
        pins.members.clear();
        let solo = Chain::new(&lead.route(""), &pins);
        super::super::super::library_net::blocking(solo.invoke(&messages)).unwrap();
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
