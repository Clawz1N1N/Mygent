use super::super::usage::Reply;
use super::{Message, Pinned, Provider, Route};
use std::cell::Cell;

// Slot numbers must match Offer::route, including gaps from unapproved pins.
pub(super) struct Chain {
    routes: Vec<(usize, Route, String)>,
    selected: Cell<usize>,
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
            routes.push((i + 2, pin.route(&pins.key), name.clone()));
        }
        Self {
            routes,
            selected: Cell::new(0),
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
        loop {
            let index = self.selected.get();
            let route = &self.routes[index].1;
            let next = index + 1 < self.routes.len();
            let used = if next { quota(route) } else { 0. };
            if used >= 98. {
                self.selected.set(index + 1);
                continue;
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
            match route.invoke(outgoing).await {
                Err(error) if next && retryable(&error) => self.selected.set(index + 1),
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
            for (model, status) in [("lead", 402), ("backup", 200), ("backup", 200)] {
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
            key: String::new(),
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
        server.join().unwrap();
    }
}
