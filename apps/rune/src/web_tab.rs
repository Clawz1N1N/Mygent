//! Web-only dedicated agent tab. The extension, not the page, owns site grants.
use super::observation::{Observation, RULES};
use super::*;
use serde_json::{Value, json};
use wasm_bindgen::prelude::*;

#[wasm_bindgen(inline_js = r#"
export async function extensionCommand(raw, origin) {
 try {
  const {runeTab}=await import(new URL('./browser.js',document.baseURI).href)
  return JSON.stringify(await runeTab(JSON.parse(raw),origin))
 } catch(e){throw String(e.message||'Browser extension unavailable.')}
}
"#)]
extern "C" {
    #[wasm_bindgen(catch)]
    async fn extensionCommand(raw: &str, origin: &str) -> Result<JsValue, JsValue>;
}

#[derive(Default)]
pub(super) struct Panel {
    pub active: bool,
    epoch: u64,
    busy: bool,
    state: Value,
    address: TextEdit,
    goal: TextEdit,
    view: Option<Observation>,
    proposal: Option<(String, Value)>,
    note: String,
}
impl Panel {
    pub fn reset(&mut self) {
        *self = Self {
            epoch: self.epoch + 1,
            ..Default::default()
        };
    }
    fn invalidate(&mut self) {
        self.epoch += 1;
        self.busy = false;
        self.view = None;
        self.proposal = None;
        self.note.clear();
    }
}
pub(super) fn open(s: &mut State) {
    let address = s.browser.tab().map(|t| t.url.clone()).unwrap_or_default();
    let p = &mut s.browser.extension;
    p.reset();
    p.active = true;
    p.address = TextEdit::new(&address);
    issue(s, json!({"action":"status"}))
}
fn issue(s: &mut State, mut cmd: Value) {
    let p = &mut s.browser.extension;
    if p.busy {
        return;
    }
    if matches!(cmd["action"].as_str(), Some("open" | "navigate")) {
        let Some(url) = destination(&p.address.text, 0).filter(|u| checked(u).is_some()) else {
            p.note = "Enter an HTTPS site.".into();
            return;
        };
        cmd["url"] = json!(url);
    }
    let origin = p.state["origin"].as_str().unwrap_or_default().to_owned();
    p.invalidate();
    p.busy = true;
    let epoch = p.epoch;
    let handle = s.handle.clone();
    wasm_bindgen_futures::spawn_local(async move {
        let result = extensionCommand(&cmd.to_string(), &origin).await;
        handle.update(move |s, _| {
            let p = &mut s.browser.extension;
            if p.epoch != epoch {
                return;
            }
            p.busy = false;
            let raw = match result {
                Ok(v) => v.as_string().unwrap_or_default(),
                Err(e) => {
                    p.note = e.as_string().unwrap_or_default();
                    p.state = Value::Null;
                    return;
                }
            };
            let Ok(state) = serde_json::from_str::<Value>(&raw) else {
                p.note = "Invalid extension response.".into();
                return;
            };
            if cmd["action"] == "snapshot" {
                p.view = Observation::parse(&raw);
                if p.view.is_none() {
                    p.note = "Could not read this page safely.".into();
                }
            }
            p.state = json!({
                "open": state["open"], "granted": state["granted"],
                "origin": state["origin"], "paused": state["paused"]
            });
        });
    });
}
fn route(s: &State) -> Option<team::Route> {
    if s.provider != Provider::Api
        || s.blocked(s.active, s.provider, "")
        || (!s.endpoint.is_empty() && s.model.text.trim().is_empty())
    {
        return None;
    }
    Some(team::Route {
        provider: s.provider,
        profile: String::new(),
        model: s.model.text.clone(),
        effort: String::new(),
        base: s.endpoint.clone(),
        api_key: s.api.key(&s.endpoint),
    })
}
fn plan(s: &mut State) {
    let Some(r) = route(s) else { return };
    let gate = budget::Gate::new(s, s.active);
    let p = &mut s.browser.extension;
    if p.busy {
        return;
    }
    let Some(view) = &p.view else { return };
    let goal = p.goal.text.trim().to_owned();
    if goal.is_empty() {
        p.note = "Describe the next step.".into();
        return;
    }
    let history = [
        Message {
            role: "system".into(),
            content: RULES.into(),
        },
        Message {
            role: "user".into(),
            content: json!({"goal":goal,"page":view.public()}).to_string(),
        },
    ];
    let ticket = match gate.reserve(&r, &history) {
        budget::Admission::Start(id) => id,
        budget::Admission::Wait(ms) => {
            p.note = format!("Limit reached. Retry in {} s.", ms.div_ceil(1000));
            return;
        }
        budget::Admission::Oversize => {
            p.note = "Page exceeds the token budget.".into();
            return;
        }
    };
    p.busy = true;
    p.note.clear();
    let epoch = p.epoch;
    let chat = s.active;
    let handle = s.handle.clone();
    wasm_bindgen_futures::spawn_local(async move {
        let result = r.invoke(&history).await;
        gate.settle(ticket, &result);
        handle.update(move |s, _| {
            let valid = s.browser.extension.epoch == epoch && chat == s.active;
            if !valid {
                return;
            }
            let result = result.map(|reply| reply.record(&mut s.chats[chat]));
            s.save();
            let same = route(s).as_ref() == Some(&r);
            let p = &mut s.browser.extension;
            p.busy = false;
            if !same || p.goal.text.trim() != goal {
                p.invalidate();
                p.note = "Task or account changed. Read again.".into();
                return;
            }
            match result {
                Err(e) => p.note = e,
                Ok(raw) => match p.view.take().and_then(|v| v.decision(&raw)) {
                    None => p.note = "No valid action. Read the page again.".into(),
                    Some((label, Value::Null)) => p.note = label,
                    Some(action) => p.proposal = Some(action),
                },
            }
        });
    });
}

pub(super) fn panel(s: &State) -> El {
    let p = &s.browser.extension;
    let t = tok::theme(s.dark);
    let note = |v: &str| text(v.to_owned()).wrap().color(t.text);
    let cmd = |id: &'static str, label: &str| {
        button(id, label, false, s.dark, move |s| {
            issue(s, json!({"action":id}))
        })
    };
    let mut page = col().w_full().gap(9.).child(
        row()
            .gap(6.)
            .child(button("leave-extension", "Browser", false, s.dark, |s| {
                s.browser.extension.reset()
            }))
            .child(note("Agent tab")),
    );
    if p.busy {
        page = page.child(note("Working…")).child(button(
            "forget",
            "Discard result",
            false,
            s.dark,
            |s| s.browser.extension.invalidate(),
        ));
    } else {
        page = page.child(cmd("status", "Refresh"));
        let opened = p.state["open"] == true;
        let paused = p.state["paused"] == true;
        if !paused {
            page = page.child(
                row()
                    .gap(5.)
                    .child(
                        text_input(&p.address, type_::BODY)
                            .key("extension-url")
                            .label("Site")
                            .placeholder("https://", t.text_secondary)
                            .min_w(0.)
                            .grow(1.)
                            .h(38.)
                            .color(t.text)
                            .on_edit(|s: &mut State| &mut s.browser.extension.address),
                    )
                    .child(if opened {
                        cmd("navigate", "Go")
                    } else {
                        cmd("open", "Open")
                    }),
            );
        }
        if opened {
            page = page.child(
                row()
                    .gap(4.)
                    .child(cmd("show", "Show"))
                    .child(if paused {
                        cmd("resume", "Resume")
                    } else {
                        cmd("pause", "Pause")
                    })
                    .child(cmd("stop", "Close tab")),
            );
            if paused {
                page = page.child(note("Paused for manual control."))
            } else if p.state["granted"] != true {
                page = page.child(note(
                    "Show the tab, choose Allow site in the extension, then refresh.",
                ))
            } else {
                page = page
                    .child(note(p.state["origin"].as_str().unwrap_or_default()))
                    .child(cmd("snapshot", "Read page"));
                if let Some((label, action)) = &p.proposal {
                    let action = action.clone();
                    page = page
                        .child(note(label))
                        .child(button(
                            "apply-action",
                            "Apply once",
                            true,
                            s.dark,
                            move |s| issue(s, action.clone()),
                        ))
                        .child(button("discard-action", "Discard", false, s.dark, |s| {
                            s.browser.extension.invalidate()
                        }));
                } else if let Some(view) = &p.view {
                    if let Some(r) = route(s) {
                        let who = if r.base.is_empty() {
                            "On-device browser model".to_owned()
                        } else {
                            format!("{} · {}", r.model, r.base)
                        };
                        page = page
                            .child(note(&who))
                            .child(
                                text_input(&p.goal, type_::BODY)
                                    .key("extension-task")
                                    .label("Task")
                                    .placeholder("Browser task", t.text_secondary)
                                    .w_full()
                                    .h(38.)
                                    .color(t.text)
                                    .on_edit(|s: &mut State| &mut s.browser.extension.goal),
                            )
                            .child(button(
                                "plan-action",
                                "Share task and excerpt below",
                                true,
                                s.dark,
                                plan,
                            ));
                    } else {
                        page = page.child(note("Choose an enabled model in this chat."))
                    }
                    page = page.child(note(&view.public().to_string()));
                }
            }
        }
    }
    if !p.note.is_empty() {
        page = page.child(note(&p.note))
    }
    col()
        .h_full()
        .grow(1.)
        .padding(12.)
        .scroll(ScrollSpec::default())
        .child(page)
}
