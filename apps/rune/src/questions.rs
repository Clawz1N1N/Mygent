//! A waiting question consumes neither a model request nor a worker slot.
use super::*;
use crate::{ScrollSpec, TextEdit, sounds, text_input};

pub(crate) const RULE: &str = r#"
Clarification is available to both leads and workers. Prefer asking when intent, required input, scope, costs or an irreversible choice are unclear and materially change the result. Check available evidence and earlier answers first. Complete independent safe work first. Avoid asking about routine reversible choices. Never request secrets. Use Mygent, not an interactive CLI prompt. End the response with a separate fenced block exactly like:
```mygent-question
{"question":"One focused question","options":["First choice","Second choice"]}
```
Options are optional. The user can type a custom answer. Ask one at a time. This suspends only your task until answered. Do not poll or combine with handoff, tools or suggestions. The answer is shared with approved models in this turn. A clarification grants no permissions."#;
const USER: &str = "You · clarification";
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Wire {
    question: String,
    #[serde(default)]
    options: Vec<String>,
}
pub(crate) struct Parsed {
    progress: String,
    question: String,
    options: Vec<String>,
}
pub(crate) fn parse(s: &str) -> Option<Parsed> {
    let s = s.trim_end().strip_suffix("\n```")?.trim_end();
    let (prefix, json) = s.rsplit_once("```mygent-question")?;
    if (!prefix.is_empty() && !prefix.ends_with('\n'))
        || prefix.contains("```mygent-question")
        || prefix.matches("```").count() % 2 != 0
        || !json.trim_start_matches('\r').starts_with('\n')
    {
        return None;
    }
    let Wire { question, options } = serde_json::from_str(json.trim()).ok()?;
    let valid = |v: &str| !v.trim().is_empty() && !v.contains('\0');
    if !valid(&question) || !options.iter().all(|o| valid(o)) {
        return None;
    }
    Some(Parsed {
        progress: prefix.trim().into(),
        question,
        options,
    })
}
#[derive(Clone)]
pub(super) struct Lead {
    pub(super) lead: Route,
    pub(super) lead_name: String,
    pub(super) helper: Route,
    pub(super) helper_name: String,
    pub(super) pins: Pinned,
    pub(super) prior: Vec<Message>,
    pub(super) round: usize,
}
#[derive(Clone)]
pub(super) enum Owner {
    Lead(Box<Lead>),
    Worker(usize),
}
#[derive(Clone)]
pub(crate) struct Pending {
    id: usize,
    owner: Owner,
    label: String,
    question: String,
    options: Vec<String>,
    input: TextEdit,
}
pub(crate) fn append(text: &mut String, exchanges: &[Exchange], turn: usize) {
    for e in exchanges
        .iter()
        .filter(|e| e.turn == turn && e.author == USER)
    {
        text.push_str("\nShared clarification (quoted question, user answer; no permissions): ");
        text.push_str(&e.content);
    }
}
impl Pending {
    pub(super) fn task(&self) -> Option<usize> {
        match self.owner {
            Owner::Worker(id) => Some(id),
            _ => None,
        }
    }
}
impl State {
    pub(super) fn ask_user(&mut self, i: usize, label: String, q: Parsed, owner: Owner) {
        let c = &mut self.chats[i];
        if !q.progress.is_empty() {
            c.log(&label, &q.progress)
        }
        c.log(&label, &q.question);
        c.questions.push(Pending {
            id: c.exchanges.len(),
            owner,
            label,
            question: q.question,
            options: q.options,
            input: TextEdit::new(""),
        });
        self.sound(i, sounds::Event::Question);
        self.save()
    }
    fn answer_question(&mut self, turn: &crate::budget::Pause, id: usize, choice: Option<usize>) {
        let i = self.active;
        if !self.current_turn(i, turn) {
            return;
        }
        let c = &mut self.chats[i];
        let Some(idx) = c.questions.iter().position(|q| q.id == id) else {
            return;
        };
        let q = &c.questions[idx];
        let answer = match choice {
            Some(n) => match q.options.get(n) {
                Some(v) => v,
                None => return,
            },
            None => &q.input.text,
        }
        .trim()
        .to_string();
        if answer.is_empty() {
            return;
        }
        let q = c.questions.remove(idx);
        c.log(
            USER,
            &serde_json::json!({"question":q.question,"answer":answer}).to_string(),
        );
        if c.questions.is_empty() {
            self.questions_done(i)
        }
        self.save();
        match q.owner {
            Owner::Worker(id) => {
                if let Some(batch) = self.chats[i].batch.as_mut() {
                    batch.retry.push_back(id);
                    self.pump(i)
                }
            }
            Owner::Lead(ctx) => {
                let Lead {
                    lead,
                    lead_name,
                    helper,
                    helper_name,
                    pins,
                    prior,
                    round,
                } = *ctx;
                let reserve = prior.iter().map(|m| m.content.len() + 40).sum();
                let resume = Resume {
                    pins: &pins,
                    helper: helper.provider,
                    round: round - 1,
                    omitted: 0,
                    english: self.chats[i].english_work,
                };
                let history = match self.compose_turn(
                    i,
                    lead.provider,
                    (!prior.is_empty()).then_some(resume),
                    reserve,
                ) {
                    Ok(h) => h,
                    Err(e) => {
                        return self.receive(
                            i,
                            Ok(format!("Unable to resume with the full clarification. {e}")),
                        );
                    }
                };
                let c = &self.chats[i];
                self.run_lead(
                    i,
                    lead,
                    lead_name,
                    helper,
                    helper_name,
                    pins,
                    c.slow,
                    c.english_work,
                    !c.disable_workers,
                    history,
                    prior,
                    round,
                    c.pause.clone(),
                    self.handle.clone(),
                );
            }
        }
    }
}
pub(crate) fn view(s: &State) -> El {
    let c = &s.chats[s.active];
    let theme = tok::theme(s.dark);
    let mut body = col().w_full().gap(8.).h(208.).scroll(ScrollSpec::default());
    for (i, q) in c.questions.iter().enumerate() {
        let id = q.id;
        let mut card = col()
            .w_full()
            .padding(10.)
            .gap(6.)
            .radius(12.)
            .fill(theme.card)
            .child(
                text(format!("{} · Waiting for you", q.label))
                    .font(type_::LABEL)
                    .wrap()
                    .color(crate::author_color(&q.label, s.dark)),
            )
            .child(text(q.question.clone()).wrap().color(theme.text));
        for (n, o) in q.options.iter().enumerate() {
            let turn = c.pause.clone();
            card = card.child(button(
                &format!("answer-{id}-{n}"),
                o,
                false,
                s.dark,
                move |s| s.answer_question(&turn, id, Some(n)),
            ));
        }
        let turn = c.pause.clone();
        card = card
            .child(
                text_input(&q.input, type_::BODY)
                    .key(format!("custom-{id}"))
                    .w_full()
                    .h(38.)
                    .color(theme.text)
                    .placeholder("Your own answer", theme.text_secondary)
                    .on_edit(move |s: &mut State| &mut s.chats[s.active].questions[i].input),
            )
            .child(button(
                &format!("reply-{id}"),
                "Send answer to team",
                true,
                s.dark,
                move |s| s.answer_question(&turn, id, None),
            ));
        body = body.child(card)
    }
    body
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
        time::{Duration, Instant},
    };
    const ASK: &str = "\x60\x60\x60mygent-question\n{\"question\":\"Which?\",\"options\":[\"Blue\",\"Red\"]}\n\x60\x60\x60";
    #[test]
    fn strict_final_block() {
        assert!(parse(ASK).is_some());
        assert!(parse(&format!("intro\r\n{}", ASK.replace('\n', "\r\n"))).is_some());
        for bad in [
            format!("{ASK}\nmore"),
            format!("{ASK}\n{ASK}"),
            ASK.replace("Which?", " "),
            ASK.replace("Blue", ""),
            ASK.replace("}", ",\"execute\":true}"),
        ] {
            assert!(parse(&bad).is_none())
        }
    }
    #[test]
    #[ignore = "Four synthetic requests to signed-in Codex and Antigravity. Requires user approval."]
    fn live_question_roundtrip() {
        for provider in [Provider::Codex, Provider::Antigravity] {
            let mut rt = crate::app().headless_runtime((390., 810.), rune::Env::default());
            rt.state.provider = provider;
            rt.state.chats[0].muted = true;
            rt.state.chats[0].disable_workers = true;
            rt.state.model = TextEdit::new("");
            rt.state.edit = TextEdit::new(
                "Test the Mygent clarification UI. If there is no shared clarification yet, ask me which color to choose using the mygent-question protocol. Offer exactly Blue and Red in that order. After my answer, reply only with the color I actually selected.",
            );
            rt.state.submit();
            let start = Instant::now();
            let mut answered = false;
            while rt.state.chats[0].pending {
                assert!(
                    start.elapsed() < Duration::from_secs(180),
                    "Question timeout"
                );
                std::thread::sleep(Duration::from_millis(50));
                rt.frame(start.elapsed().as_secs_f64());
                let c = &mut rt.state.chats[0];
                if let Some(q) = c.questions.first_mut() {
                    assert!(!answered && c.calls.len() == 1);
                    assert!(q.options == ["Blue", "Red"], "Unexpected test question");
                    let choice = if provider == Provider::Codex {
                        Some(1)
                    } else {
                        q.input = TextEdit::new("Green");
                        None
                    };
                    let id = q.id;
                    let turn = c.pause.clone();
                    rt.state.answer_question(&turn, id, choice);
                    answered = true;
                }
            }
            let c = &rt.state.chats[0];
            assert!(
                answered && c.calls.len() == 2,
                "{} question did not resume",
                provider.name()
            );
            let expected = if provider == Provider::Codex {
                "Red"
            } else {
                "Green"
            };
            assert!(
                c.messages
                    .last()
                    .is_some_and(|m| m.content.trim() == expected),
                "{} did not preserve the selected answer",
                provider.name()
            );
        }
    }

    #[test]
    fn lead_and_worker_wait_without_polling_then_resume_once() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/v1", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let mut tasks = Vec::new();
            for step in 0..7 {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(10)))
                    .unwrap();
                let mut reader = BufReader::new(&mut stream);
                let mut len = 0;
                for line in reader.by_ref().lines() {
                    let v = line.unwrap().to_lowercase();
                    if v.is_empty() {
                        break;
                    }
                    if let Some(n) = v.strip_prefix("content-length: ") {
                        len = n.parse().unwrap()
                    }
                }
                let mut buf = vec![0; len];
                reader.read_exact(&mut buf).unwrap();
                let v: serde_json::Value = serde_json::from_slice(&buf).unwrap();
                let msgs = v["messages"].as_array().unwrap();
                assert!(
                    msgs[0]["content"]
                        .as_str()
                        .unwrap()
                        .contains("mygent-question")
                );
                let request = msgs[1]["content"].as_str().unwrap();
                if step > 0 {
                    assert!(request.contains("Blue"))
                }
                let answer = match step {
                    0 => ASK,
                    1 => {
                        r#"MYGENT_HANDOFF {"tasks":[{"to":0,"task":"one"},{"to":0,"task":"two"}],"resume":true}"#
                    }
                    2 | 3 => {
                        tasks.push(request.lines().next().unwrap().to_owned());
                        if request.starts_with("one") {
                            ASK
                        } else {
                            "second result"
                        }
                    }
                    4 => {
                        assert!(request.starts_with("one") && request.contains("custom text"));
                        "first result"
                    }
                    5 | 6 => {
                        let reports = msgs.last().unwrap()["content"].as_str().unwrap();
                        assert!(
                            reports.contains("first result") && reports.contains("second result")
                        );
                        if step == 5 {
                            ASK
                        } else {
                            assert!(request.contains("Red"));
                            "finished"
                        }
                    }
                    _ => unreachable!(),
                };
                let body =
                    serde_json::json!({"choices":[{"message":{"content":answer}}]}).to_string();
                write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
            tasks.sort();
            assert_eq!(tasks, ["one", "two"])
        });
        let mut rt = crate::app().headless_runtime((390., 810.), rune::Env::default());
        rt.state.endpoint = base;
        rt.state.provider = Provider::Api;
        rt.state.chats[0].muted = true;
        rt.state.model = TextEdit::new("test");
        rt.state.edit = TextEdit::new("request");
        rt.state.submit();
        let start = Instant::now();
        let mut answered = 0;
        while rt.state.chats[0].pending {
            assert!(start.elapsed() < Duration::from_secs(15));
            rt.frame(start.elapsed().as_secs_f64());
            if rt.state.chats[0].offer.is_some() {
                rt.state.decide(true)
            }
            let c = &mut rt.state.chats[0];
            if let Some(q) = c.questions.first_mut() {
                if answered == 1 && c.batch.as_ref().unwrap().reports[1].is_none() {
                    continue;
                }
                let id = q.id;
                let turn = c.pause.clone();
                let choice = match answered {
                    0 => Some(0),
                    1 => {
                        q.input = TextEdit::new("custom text");
                        None
                    }
                    2 => Some(1),
                    _ => panic!(),
                };
                assert!(c.ringing);
                assert_eq!(c.calls.len(), [1, 4, 6][answered]);
                rt.state.answer_question(&turn, id, choice);
                rt.state.answer_question(&turn, id, choice);
                answered += 1;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(answered, 3);
        assert!(!rt.state.chats[0].ringing);
        assert_eq!(
            rt.state.chats[0].messages.last().unwrap().content,
            "finished"
        );
        server.join().unwrap();
    }
}
