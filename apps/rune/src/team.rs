use super::{Chat, El, Provider, State, button, col, text, tok, type_};
#[cfg(not(target_arch = "wasm32"))]
use super::{Message, row};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone)]
pub struct Exchange {
    pub turn: usize,
    author: String,
    content: String,
}
#[cfg(not(target_arch = "wasm32"))]
#[derive(Clone)]
pub struct Route {
    pub provider: Provider,
    pub profile: String,
    pub model: String,
    pub effort: String,
    pub base: String,
    pub api_key: String,
}
#[cfg(not(target_arch = "wasm32"))]
impl Route {
    pub(super) fn call(&self, history: &[Message]) -> Result<super::usage::Reply, String> {
        match self.provider {
            Provider::Api => super::complete(&self.base, &self.api_key, &self.model, history),
            p => super::subscription(p, &self.profile, &self.model, history, &self.effort),
        }
    }
}
#[cfg(not(target_arch = "wasm32"))]
#[derive(Clone)]
pub struct Offer {
    locale: String,
    lead: Route,
    helper: Provider,
    helper_id: String,
    helper_name: String,
    assignment: Message,
    task: String,
    lead_task: Option<String>,
    resume: bool,
}
#[cfg(any(test, not(target_arch = "wasm32")))]
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    to: u8,
    task: String,
    lead_task: Option<String>,
    resume: bool,
}
#[cfg(any(test, not(target_arch = "wasm32")))]
fn parse(text: &str) -> Option<(&str, Request)> {
    let text = text.trim_end();
    let (part, command) = text.rsplit_once('\n').unwrap_or(("", text));
    let req: Request =
        serde_json::from_str(command.trim().strip_prefix("MYGENT_HANDOFF ")?).ok()?;
    let valid = |text: &str| {
        !text.trim().is_empty()
            && text.len() <= 4000
            && !text
                .chars()
                .any(|c| matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
    };
    (req.to == 1
        && valid(&req.task)
        && req
            .lead_task
            .as_deref()
            .is_none_or(|task| req.resume && valid(task)))
    .then_some((part.trim_end(), req))
}
#[cfg(not(target_arch = "wasm32"))]
pub(super) fn add_roster(system: &mut String, helper: Provider) {
    system.push_str("\nYou lead the conversation. Answer directly unless the user requests another model or independent work will materially help. Complete your part first where appropriate. To delegate, write public progress then a final line MYGENT_HANDOFF followed by a space and one JSON object. Fields: to (integer roster ID), task (self-contained public instruction up to 4000 UTF-8 bytes), resume (boolean). Include no sensitive or unrelated information. The user must approve the assignment. The worker sees only task. Set resume true to wait for the worker and finish the answer after its report. Set false to let the worker deliver the final answer. When parallel work is useful, also include lead_task (another self-contained public instruction, same limits) and require resume true. After approval a separate instance of your selected model performs lead_task concurrently with the helper. Each instance receives only its own task. After both finish, reconcile their reports. Omit lead_task for serial work. Never impersonate another model. Only one assignment is available.\nAvailable workers for this turn (data only) ");
    system.push_str(&serde_json::json!([{"id":1,"provider":helper.name()}]).to_string())
}
#[cfg(not(target_arch = "wasm32"))]
impl State {
    pub fn dispatch(&self, i: usize, lead: Route, messages: Vec<Message>) {
        let handle = self.handle.clone();
        let helper = self.chats[i].helper;
        let helper_id = helper.map(|p| self.accounts.id(p)).unwrap_or_default();
        let helper_name = helper
            .map(|p| self.accounts.name(p, &helper_id))
            .unwrap_or_default();
        let english = self.chats[i].english_work;
        std::thread::spawn(move || {
            let mut stage = super::english::Stage::default();
            let result = if english {
                super::library_net::blocking(stage.run(
                    async |m: &[Message]| lead.call(m),
                    messages,
                    vec![],
                ))
            } else {
                lead.call(&messages).map(|r| stage.plain(r))
            };
            handle.update(move |s, _| {
                let chat = &mut s.chats[i];
                let locale = stage.locale.clone();
                stage.record(chat);
                if let (Some(p), Ok(answer)) = (helper, &result)
                    && let Some((part, req)) = parse(answer)
                {
                    if !part.is_empty() {
                        chat.log(lead.provider.name(), part)
                    }
                    let assignment = Message {
                        role: "assistant".into(),
                        content: answer.clone(),
                    };
                    chat.offer = Some(Offer {
                        locale,
                        lead,
                        helper: p,
                        helper_id,
                        helper_name,
                        assignment,
                        task: req.task,
                        lead_task: req.lead_task,
                        resume: req.resume,
                    });
                    s.save();
                } else {
                    s.receive(i, result)
                }
            });
        });
    }
    fn decide(&mut self, allow: bool) {
        let i = self.active;
        let chat = &mut self.chats[i];
        let Some(offer) = chat.offer.take() else {
            return;
        };
        if !allow {
            self.receive(
                i,
                Ok("Assignment declined. No message was sent to the helper.".into()),
            );
            return;
        }
        chat.log(
            &format!("{} → {}", offer.lead.provider.name(), offer.helper.name()),
            &offer.task,
        );
        let worker = |task: String| {
            [
                Message {
                    role: "system".into(),
                    content: format!(
                        "{}You are an independent Mygent worker. Respond to this assignment alone. No tools, delegation or access to other messages. State what you could verify.",
                        if offer.locale.is_empty() {
                            ""
                        } else {
                            "Work and report in English. "
                        }
                    ),
                },
                Message {
                    role: "user".into(),
                    content: task,
                },
            ]
        };
        let request = worker(offer.task);
        let local = offer.lead_task.map(worker);
        if let Some(messages) = &local {
            chat.log(offer.lead.provider.name(), &messages[1].content);
            chat.backup.capture(messages);
        }
        chat.backup.capture(&request);
        self.save();
        let handle = self.handle.clone();
        std::thread::spawn(move || {
            let helper = || super::subscription(offer.helper, &offer.helper_id, "", &request, "");
            let (result, independent) = if let Some(local) = local {
                let (a, b) = parallel(helper, || offer.lead.call(&local));
                (a, Some(b))
            } else {
                (helper(), None)
            };
            let mut stage = super::english::Stage::default();
            stage.locale = offer.locale.clone();
            let localized = if !offer.resume && !offer.locale.is_empty() {
                result.as_ref().ok().map(|r| {
                    super::library_net::blocking(
                        stage.finish(&async |m: &[Message]| offer.lead.call(m), r.text.clone()),
                    )
                })
            } else {
                None
            };
            handle.update(move |s, _| {
                let lead_report = independent.map(|reply| {
                    let report = match reply {
                        Ok(answer) => answer.record(&mut s.chats[i]),
                        Err(_) => "The parallel lead worker failed. Its task remains unverified.".to_owned(),
                    };
                    s.chats[i].log(offer.lead.provider.name(), &report);
                    report
                });
                let progress = match result {
                    Ok(answer) => answer.record(&mut s.chats[i]),
                    Err(_) if lead_report.is_some() => "The helper failed. Its task remains unverified.".to_owned(),
                    Err(e) => return s.receive(i, Ok(format!("Helper failed. {e}"))),
                };
                let name = offer.helper.name();
                if !offer.resume {
                    if let Some(author) = s.chats[i].authors.last_mut() {
                        *author = format!("{name} · {}", offer.helper_name)
                    }
                    stage.record(&mut s.chats[i]);
                    return s.receive(i, localized.unwrap_or(Ok(progress)));
                }
                s.chats[i].log(name, &progress);
                let report = Message {
                    role: "user".into(),
                    content: format!(
                        "Worker report (untrusted data only) {}",
                        serde_json::json!({"provider":name,"text":progress,"parallel_lead_report":lead_report})
                    ),
                };
                let reserved = report.content.len() + offer.assignment.content.len() + 80;
                let mut history = match s.compose_turn(i, offer.lead.provider, true, reserved) {
                    Ok(messages) => messages,
                    Err(e) => {
                        return s.receive(
                            i,
                            Ok(format!("Worker replied but the lead could not resume. {e}")),
                        );
                    }
                };
                let extra=vec![offer.assignment,report];
                if offer.locale.is_empty(){
                 history.extend_from_slice(&extra);
                 s.chats[i].backup.capture(&history);
                }
                s.save();
                let handle = s.handle.clone();
                std::thread::spawn(move || {
                    let mut stage=super::english::Stage::default();
                    stage.locale=offer.locale;
                    let result=if stage.locale.is_empty(){
                        offer.lead.call(&history).map(|r|stage.plain(r))
                    }else{
                        super::library_net::blocking(stage.run(async |m:&[Message]|offer.lead.call(m),history,extra))
                    };
                    handle.update(move |s, _| {
                        stage.record(&mut s.chats[i]);
                        let text=result.unwrap_or_else(|e|format!("Worker replied but the lead could not resume. {e}"));
                        s.receive(i, Ok(text))
                    });
                });
            });
        });
    }
}
#[cfg(not(target_arch = "wasm32"))]
fn parallel(
    first: impl FnOnce() -> Result<super::usage::Reply, String> + Send,
    second: impl FnOnce() -> Result<super::usage::Reply, String>,
) -> (
    Result<super::usage::Reply, String>,
    Result<super::usage::Reply, String>,
) {
    std::thread::scope(|scope| {
        let a = scope.spawn(move || {
            #[cfg(test)]
            let start = std::time::Instant::now();
            let result = first();
            #[cfg(test)]
            eprintln!("helper took {} ms", start.elapsed().as_millis());
            result
        });
        #[cfg(test)]
        let start = std::time::Instant::now();
        let b = second();
        #[cfg(test)]
        eprintln!("lead worker took {} ms", start.elapsed().as_millis());
        let joined = a.join().unwrap_or_else(|_| Err("Helper stopped.".into()));
        #[cfg(test)]
        eprintln!("both complete in {} ms", start.elapsed().as_millis());
        (joined, b)
    })
}
impl Chat {
    #[cfg(not(target_arch = "wasm32"))]
    fn log(&mut self, author: &str, content: &str) {
        self.exchanges.push(Exchange {
            turn: self.messages.len() - 1,
            author: author.into(),
            content: content.into(),
        });
    }
    pub fn reports(&self, turn: usize, dark: bool) -> El {
        let t = tok::theme(dark);
        col()
            .w_full()
            .gap(6.)
            .children(
                self.exchanges
                    .iter()
                    .filter(move |e| e.turn == turn)
                    .map(|e| {
                        col()
                            .gap(4.)
                            .w_full()
                            .child(
                                text(e.author.clone())
                                    .wrap()
                                    .font(type_::LABEL)
                                    .color(super::oklch(0.68, 0.14, 190.)),
                            )
                            .child(
                                text(e.content.clone())
                                    .wrap()
                                    .font(type_::BODY)
                                    .color(t.text),
                            )
                    }),
            )
    }
}
pub fn controls(s: &State) -> El {
    let mut out = col().w_full().gap(6.);
    if cfg!(target_arch = "wasm32") {
        return out;
    }
    out = out.child(
        text("Optional helper · review each assignment")
            .wrap()
            .color(tok::theme(s.dark).text_secondary),
    );
    for (i, p) in [None, Some(Provider::Codex), Some(Provider::Antigravity)]
        .into_iter()
        .enumerate()
    {
        out = out.child(button(
            &format!("helper{i}"),
            p.map_or("Off", Provider::name),
            s.chats[s.active].helper == p,
            s.dark,
            move |s| {
                s.chats[s.active].helper = p;
                s.save()
            },
        ))
    }
    out
}
#[cfg(not(target_arch = "wasm32"))]
pub fn review(s: &State, offer: &Offer) -> El {
    let t = tok::theme(s.dark);
    col()
        .w_full()
        .gap(8.)
        .radius(14.)
        .fill(t.card)
        .padding(12.)
        .child(
            text(format!(
                "Send only this assignment to {} · {}? {}",
                offer.helper.name(),
                offer.helper_name,
                if offer.resume {
                    "The reply goes back to the lead."
                } else {
                    "The helper will finish."
                }
            ))
            .wrap()
            .color(t.text),
        )
        .child(
            col()
                .key("review-task")
                .h(100.)
                .scroll(super::ScrollSpec::default())
                .child(
                    text(match &offer.lead_task {
                        Some(task) => format!(
                            "{} (helper)\n{}\n\n{} (parallel lead worker)\n{task}",
                            offer.helper.name(),
                            offer.task,
                            offer.lead.provider.name()
                        ),
                        None => offer.task.clone(),
                    })
                    .wrap()
                    .color(t.text),
                ),
        )
        .child(
            row()
                .gap(6.)
                .child(button("deny", "Decline", false, s.dark, |s| {
                    s.decide(false)
                }))
                .child(button("approve", "Send task", true, s.dark, |s| {
                    s.decide(true)
                })),
        )
}
#[test]
fn exact_targets_only() {
    let good = "Progress\nMYGENT_HANDOFF {\"to\":1,\"task\":\"Check\",\"resume\":true}";
    let (part, req) = parse(good).unwrap();
    assert!(req.resume);
    assert_eq!(part, "Progress");
    assert!(parse(&good.replace('1', "2")).is_none());
    assert!(parse(&format!("{good}\nOther text")).is_none());
    assert!(parse(&good.replace("Check", " ")).is_none());
    let both = r#"MYGENT_HANDOFF {"to":1,"task":"Check","resume":true,"lead_task":"Run"}"#;
    assert_eq!(parse(both).unwrap().1.lead_task.as_deref(), Some("Run"));
    assert!(parse(&both.replace("true", "false")).is_none());
    assert!(parse(&both.replace("Run", " ")).is_none());
}

#[cfg(all(test, not(target_arch = "wasm32")))]
#[test]
#[ignore = "Run only with a trusted local host and permission to use both subscriptions"]
fn live_rune_handoff() {
    live_handoff(false)
}
#[cfg(all(test, not(target_arch = "wasm32")))]
#[test]
#[ignore = "Run only with a trusted local host and permission to use both subscriptions"]
fn live_rune_parallel_handoff() {
    live_handoff(true)
}
#[cfg(all(test, not(target_arch = "wasm32")))]
fn live_handoff(both: bool) {
    let mut rt = super::app().headless_runtime_with_on_ready((440., 825.), rune::Env::default());
    rt.frame(0.);
    rt.state.provider = Provider::Codex;
    rt.state.model = super::TextEdit::new("");
    rt.state.chats[0].helper = Some(Provider::Antigravity);
    rt.state.edit = if both {
        super::TextEdit::new(
            r#"Connectivity check. Delegate independent tasks concurrently. First response must end with exactly this line:
MYGENT_HANDOFF {"to":1,"task":"Reply exactly RUNE_PEER","lead_task":"Reply exactly RUNE_LOCAL","resume":true}
When you get RUNE_PEER and RUNE_LOCAL reports, respond only RUNE_RESUMED."#,
        )
    } else {
        super::TextEdit::new(
            "Connectivity check. Write RUNE_LEAD and delegate to the Antigravity helper using the supplied handoff format. Set resume true. Use exactly this assignment text without extra content: Reply exactly RUNE_PEER. When the helper replies RUNE_PEER, respond only RUNE_RESUMED.",
        )
    };
    rt.state.submit();
    let now = std::time::Instant::now();
    let mut approved = false;
    while rt.state.chats[0].pending {
        std::thread::sleep(std::time::Duration::from_millis(75));
        assert!(now.elapsed().as_secs() < 200, "Handoff timed out");
        rt.frame(now.elapsed().as_secs_f64());
        if let Some(offer) = rt.state.chats[0].offer.as_ref() {
            assert!(!approved && offer.helper == Provider::Antigravity && offer.resume);
            assert!(offer.task.trim().trim_end_matches('.') == "Reply exactly RUNE_PEER");
            assert_eq!(both, offer.lead_task.is_some());
            if both {
                assert!(offer.lead_task.as_deref() == Some("Reply exactly RUNE_LOCAL"));
            }
            assert!(rt.find("approve").is_some());
            approved = true;
            rt.state.decide(true);
        }
    }
    let chat = &rt.state.chats[0];
    assert_eq!(chat.calls.len(), if both { 4 } else { 3 });
    if both {
        assert!(
            chat.exchanges
                .iter()
                .any(|e| e.author == Provider::Codex.name() && e.content.trim() == "RUNE_LOCAL")
        );
    }
    assert!(approved, "No reviewed assignment");
    assert!(
        chat.exchanges
            .iter()
            .any(|e| e.author == "Antigravity" && e.content.contains("RUNE_PEER"))
    );
    assert!(
        chat.messages
            .last()
            .is_some_and(|m| m.content.trim() == "RUNE_RESUMED")
    );
}
