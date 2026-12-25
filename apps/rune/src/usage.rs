use super::{Chat, Message};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Usage {
    pub turn: usize,
    model: String,
    input: u64,
    output: u64,
    cache: Option<u64>,
    estimated: bool,
    system: usize,
    #[serde(default)]
    account: String,
    #[serde(default)]
    millis: u64,
}
pub struct Reply {
    pub text: String,
    count: Usage,
}

impl Reply {
    #[cfg(not(target_arch = "wasm32"))]
    pub(crate) fn shared_counts(&self) -> serde_json::Value {
        if self.count.estimated {
            return serde_json::Value::Null;
        }
        serde_json::json!({"input_tokens":self.count.input,"output_tokens":self.count.output,
            "input_tokens_details":{"cached_tokens":self.count.cache}})
    }
    pub(super) fn tokens(&self) -> u64 {
        self.count.input.saturating_add(self.count.output)
    }
    pub(super) fn measured(mut self, account: String, millis: u64) -> Self {
        self.count.account = account;
        self.count.millis = millis;
        self
    }
    pub fn read(text: &str, data: &Value, messages: &[Message], model: &str) -> Self {
        let u = &data["usage"];
        let input = u["input_tokens"]
            .as_u64()
            .or_else(|| u["prompt_tokens"].as_u64());
        let output = u["output_tokens"]
            .as_u64()
            .or_else(|| u["completion_tokens"].as_u64());
        let cache = u
            .pointer("/input_tokens_details/cached_tokens")
            .or_else(|| u.pointer("/prompt_tokens_details/cached_tokens"))
            .and_then(Value::as_u64);
        let count = Usage {
            turn: 0,
            account: String::new(),
            millis: 0,
            model: data["model"]
                .as_str()
                .unwrap_or(model)
                .chars()
                .take(100)
                .collect(),
            input: input.unwrap_or_else(|| {
                messages
                    .iter()
                    .map(|m| m.content.chars().count().div_ceil(3) as u64)
                    .sum()
            }),
            output: output.unwrap_or_else(|| text.chars().count().div_ceil(3) as u64),
            cache,
            estimated: input.is_none() || output.is_none(),
            system: messages
                .first()
                .filter(|m| m.role == "system")
                .map_or(0, |m| m.content.chars().count()),
        };
        Self {
            text: text.into(),
            count,
        }
    }
    #[cfg(not(any(target_arch = "wasm32", target_os = "android")))]
    pub fn summary(&self) -> String {
        totals(std::slice::from_ref(&self.count))
    }
    pub fn record(mut self, chat: &mut Chat) -> String {
        self.count.turn = chat.messages.len() / 2;
        chat.calls.push(self.count);
        self.text
    }
}
pub(super) fn account(chats: &[Chat], key: &str) -> String {
    use std::fmt::Write;
    let mut out = String::new();
    for (i, c) in chats.iter().enumerate() {
        let calls: Vec<_> = c.calls.iter().filter(|r| r.account == key).collect();
        if calls.is_empty() {
            continue;
        }
        let title: String = c
            .messages
            .first()
            .map(|m| m.content.chars().take(48).collect())
            .unwrap_or_default();
        let models = calls
            .iter()
            .map(|r| r.model.as_str())
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .collect::<Vec<_>>()
            .join(", ");
        let _ = writeln!(
            out,
            "#{} {} · {}\n{} replies · {} · {}",
            i + 1,
            c.project,
            title,
            calls.len(),
            models,
            aggregate(calls)
        );
    }
    if out.is_empty() {
        "No recorded replies for this account.".into()
    } else {
        out
    }
}
fn totals(calls: &[Usage]) -> String {
    aggregate(calls)
}
fn aggregate<'a>(calls: impl IntoIterator<Item = &'a Usage>) -> String {
    let (mut duration, mut tokens) = (0u64, 0u64);
    let (mut i, mut o, mut c, mut missing, mut estimate) = (0u64, 0u64, 0u64, false, false);
    for r in calls {
        if r.millis > 0 {
            duration = duration.saturating_add(r.millis);
            tokens = tokens.saturating_add(r.output);
        }
        i = i.saturating_add(r.input);
        o = o.saturating_add(r.output);
        c = c.saturating_add(r.cache.unwrap_or_default());
        missing |= r.cache.is_none();
        estimate |= r.estimated;
    }
    let rate = if duration > 0 {
        format!(
            " · {:.1} out/s incl. latency",
            tokens as f64 * 1000.0 / duration as f64
        )
    } else {
        String::new()
    };
    format!(
        "{}In {i} · Out {o} · Cache {}{rate}",
        if estimate { "≈ " } else { "" },
        if missing && c == 0 {
            "—".to_string()
        } else if missing {
            format!("≥{c}")
        } else {
            c.to_string()
        }
    )
}
impl Chat {
    pub fn total(&self) -> String {
        totals(&self.calls)
    }
    pub fn details(&self, turn: usize) -> String {
        self.calls
            .iter()
            .filter(|r| r.turn == turn)
            .map(|r| {
                format!(
                    "{} · {}{} in · {} out · {} cached · {} system chars",
                    r.model,
                    if r.estimated { "≈ " } else { "" },
                    r.input,
                    r.output,
                    r.cache.map_or("—".into(), |n| n.to_string()),
                    r.system
                )
            })
            .collect::<Vec<_>>()
            .join("\n")
    }
}
#[test]
fn cached_tokens_are_part_of_input() {
    let mut c = Chat::default();
    Reply::read("ok",&serde_json::json!({"usage":{"input_tokens":120,"output_tokens":8,"input_tokens_details":{"cached_tokens":100}}}),&[],"demo").record(&mut c);
    assert_eq!(c.total(), "In 120 · Out 8 · Cache 100");
    Reply::read("yes", &Value::Null, &[], "worker").record(&mut c);
    assert_eq!(c.total(), "≈ In 120 · Out 9 · Cache ≥100");
}

#[test]
fn usage_is_scoped_by_account_and_old_records_still_load() {
    let mut c = Chat::default();
    let data = serde_json::json!({"usage":{"input_tokens":4,"output_tokens":6}});
    Reply::read("done", &data, &[], "worker")
        .measured("alpha".into(), 2000)
        .record(&mut c);
    Reply::read("ok", &data, &[], "other")
        .measured("beta".into(), 1500)
        .record(&mut c);
    let info = account(std::slice::from_ref(&c), "alpha");
    assert!(info.contains("3.0 out/s") && info.contains("worker") && !info.contains("other"));
    let mut old = serde_json::to_value(&c.calls[0]).unwrap();
    old.as_object_mut().unwrap().remove("millis");
    old.as_object_mut().unwrap().remove("account");
    assert!(
        serde_json::from_value::<Usage>(old)
            .unwrap()
            .account
            .is_empty()
    );
}
