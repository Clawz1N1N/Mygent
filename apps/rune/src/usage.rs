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
}
pub struct Reply {
    pub text: String,
    count: Usage,
}

impl Reply {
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
fn totals(calls: &[Usage]) -> String {
    let (mut i, mut o, mut c, mut missing, mut estimate) = (0u64, 0u64, 0u64, false, false);
    for r in calls {
        i = i.saturating_add(r.input);
        o = o.saturating_add(r.output);
        c = c.saturating_add(r.cache.unwrap_or_default());
        missing |= r.cache.is_none();
        estimate |= r.estimated;
    }
    format!(
        "{}In {i} · Out {o} · Cache {}",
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
