//! Mygent native client. Each response is routed to the conversation that started it.
use rune::tok::{self, motion, type_};
use rune::{
    App, AppHandle, AppSpec, Cx, El, ScrollSpec, TextEdit, TextStyle, col, el, oklch, row, text,
    text_input,
};
use serde::{Deserialize, Serialize};
#[derive(Default, Clone, Serialize, Deserialize)]
struct Chat {
    messages: Vec<Message>,
    draft: String,
    #[serde(skip)]
    pending: bool,
    #[serde(skip)]
    error: String,
}
#[derive(Clone, Serialize, Deserialize)]
struct Message {
    role: String,
    content: String,
}
struct State {
    chats: Vec<Chat>,
    active: usize,
    edit: TextEdit,
    model: TextEdit,
    handle: AppHandle<State>,
    dark: bool,
    history: bool,
    settings: bool,
    endpoint: String,
    provider: Provider,
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum Provider {
    Api,
    Codex,
    Antigravity,
}
impl Provider {
    fn name(self) -> &'static str {
        match self {
            Self::Api => "API",
            Self::Codex => "ChatGPT",
            Self::Antigravity => "Antigravity",
        }
    }
}
fn endpoint() -> String {
    #[cfg(target_arch = "wasm32")]
    return "On-device browser model".to_string();
    #[cfg(not(target_arch = "wasm32"))]
    std::env::var("MYGENT_RUNE_BASE_URL").unwrap_or_else(|_| "http://127.0.0.1:11434/v1".into())
}
impl State {
    fn switch(&mut self, index: usize) {
        self.chats[self.active].draft = self.edit.text.clone();
        if index == self.chats.len() {
            self.chats.push(Chat::default());
        }
        self.active = index;
        self.history = false;
        self.edit = TextEdit::new(self.chats[index].draft.clone());
    }
    fn receive(&mut self, i: usize, result: Result<String, String>) {
        let chat = &mut self.chats[i];
        chat.pending = false;
        match result {
            Ok(content) => chat.messages.push(Message {
                role: "assistant".into(),
                content,
            }),
            Err(err) => {
                chat.error = err;
                if let Some(message) = chat.messages.pop() {
                    let draft = if i == self.active {
                        &self.edit.text
                    } else {
                        &chat.draft
                    };
                    chat.draft = if draft.is_empty() {
                        message.content
                    } else {
                        format!("{}\n{}", message.content, draft)
                    };
                    if i == self.active {
                        self.edit = TextEdit::new(chat.draft.clone())
                    }
                }
            }
        }
    }
    fn submit(&mut self) {
        let i = self.active;
        let chat = &mut self.chats[i];
        let body = self.edit.text.trim();
        if body.is_empty() || chat.pending {
            return;
        }
        let model = self.model.text.trim().to_owned();
        if model.is_empty() && self.provider == Provider::Api {
            self.settings = true;
            return;
        }
        chat.error.clear();
        chat.messages.push(Message {
            role: "user".into(),
            content: body.to_owned(),
        });
        chat.draft.clear();
        self.edit = TextEdit::new("");
        chat.pending = true;
        let handle = self.handle.clone();
        let messages = chat.messages.clone();
        #[cfg(not(target_arch = "wasm32"))]
        {
            let base = self.endpoint.clone();
            let provider = self.provider;
            std::thread::spawn(move || {
                let result = match provider {
                    Provider::Api => complete(&base, &model, &messages),
                    other => subscription(other, &model, &messages),
                };
                handle.update(move |s, _| s.receive(i, result));
            });
        }
        #[cfg(target_arch = "wasm32")]
        wasm_bindgen_futures::spawn_local(async move {
            let response = browser_reply(&serde_json::to_string(&messages).unwrap())
                .await
                .map_err(|_| {
                    "On-device model unavailable. Enable the browser LanguageModel API.".to_owned()
                });
            handle.update(move |s, _| s.receive(i, response));
        });
    }
}
#[cfg(not(target_arch = "wasm32"))]
fn subscription(provider: Provider, model: &str, messages: &[Message]) -> Result<String, String> {
    let route = match provider {
        Provider::Codex => "codex",
        Provider::Antigravity => "agy-chat",
        Provider::Api => return Err("Choose a subscription".into()),
    };
    let endpoint = "http://127.0.0.1:17347";
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .max_redirects(0)
        .proxy(None)
        .timeout_global(Some(std::time::Duration::from_secs(190)))
        .build()
        .into();
    let mut request = agent
        .post(format!("{endpoint}/bridge/{route}"))
        .header("Origin", endpoint)
        .header("X-Mygent-Client", "desktop-v1")
        .header("Content-Type", "application/json");
    if !model.is_empty() {
        request = request.header("X-Mygent-Model", model);
    }
    let mut result = request
        .send_json(messages)
        .map_err(|_| "Open the local Mygent desktop host and check this account.")?;
    let data: serde_json::Value = result
        .body_mut()
        .with_config()
        .limit(4 * 1024 * 1024)
        .read_json()
        .map_err(|_| "Invalid Mygent response")?;
    data.get("result")
        .and_then(|s| s.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| {
            format!(
                "{} did not return a reply. Check login and quota.",
                provider.name()
            )
        })
}
#[cfg(not(target_arch = "wasm32"))]
fn complete(base: &str, model: &str, messages: &[Message]) -> Result<String, String> {
    let base = base.trim_end_matches('/');
    let url = format!("{base}/chat/completions");
    let uri: ureq::http::Uri = url.parse().map_err(|_| "Invalid API endpoint")?;
    if uri.authority().is_none_or(|a| a.as_str().contains('@'))
        || uri.query().is_some()
        || !(uri.scheme_str() == Some("https")
            || uri.scheme_str() == Some("http")
                && matches!(uri.host(), Some("127.0.0.1" | "localhost" | "[::1]")))
    {
        return Err("Use HTTPS or a loopback HTTP endpoint".into());
    }
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .max_redirects(0)
        .timeout_global(Some(std::time::Duration::from_secs(120)))
        .build()
        .into();
    let mut req = agent.post(&url);
    if let (Ok(key), Ok(configured)) = (
        std::env::var("MYGENT_RUNE_API_KEY"),
        std::env::var("MYGENT_RUNE_BASE_URL"),
    ) && configured.trim_end_matches('/') == base
    {
        req = req.header("Authorization", format!("Bearer {key}"));
    }
    let mut result = req
        .send_json(serde_json::json!({"model":model,"stream":false,"messages":messages}))
        .map_err(|e| match e {
            ureq::Error::StatusCode(c) => format!("Provider returned HTTP {c}"),
            _ => "Check your endpoint and connection.".into(),
        })?;
    let data: serde_json::Value = result
        .body_mut()
        .with_config()
        .limit(4 * 1024 * 1024)
        .read_json()
        .map_err(|_| "Invalid response")?;
    data.pointer("/choices/0/message/content")
        .and_then(|v| v.as_str())
        .filter(|v| !v.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| "No text in the model response.".into())
}
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen(
    inline_js = "export async function browser_reply(data){const a=JSON.parse(data),q=a.pop();const s=await LanguageModel.create({initialPrompts:a});try{return await s.prompt(q.content)}finally{s.destroy()}}"
)]
extern "C" {
    #[wasm_bindgen(catch)]
    async fn browser_reply(data: &str) -> Result<String, JsValue>;
}
fn button(
    key: &str,
    name: &str,
    active: bool,
    dark: bool,
    action: impl Fn(&mut State) + Clone + 'static,
) -> El {
    let t = tok::theme(dark);
    let accent = oklch(0.63, 0.19, 40.);
    el().key(key.to_owned())
        .role("button")
        .label(name.to_owned())
        .focusable(true)
        .h(36.)
        .px(12.)
        .center()
        .radius(10.)
        .motion(motion::SNAPPY)
        .fill(if active { accent } else { t.card })
        .hover_fill(if active {
            accent.brightness(1.09)
        } else {
            t.hover
        })
        .child(text(name.to_owned()).font(type_::LABEL).color(if active {
            rune::Color::WHITE
        } else {
            t.text
        }))
        .on_press(action)
}
fn view(s: &State, cx: &mut Cx<State>) -> El {
    let (width, _) = cx.window_size();
    let small = width < 690.;
    let [top, right, bottom, left] = cx.safe_area();
    let t = tok::theme(s.dark);
    let chat = &s.chats[s.active];
    let mut root = row()
        .w_full()
        .h_full()
        .fill(t.bg)
        .pl(left)
        .pr(right)
        .pt(top)
        .pb(bottom.max(cx.keyboard_inset()));
    let side = col()
        .key("rail")
        .w(if small { width - left - right } else { 230. })
        .h_full()
        .fill(t.card)
        .padding(15.)
        .gap(12.)
        .child(
            row()
                .items_center()
                .gap(8.)
                .child(text("Mygent").font(type_::TITLE).color(t.text).grow(1.))
                .child(button(
                    "theme",
                    if s.dark { "Light" } else { "Dark" },
                    false,
                    s.dark,
                    |s| s.dark = !s.dark,
                )),
        )
        .child(button("new", "+   New chat", true, s.dark, |s| {
            s.switch(s.chats.len())
        }))
        .child(
            text("Recent")
                .color(t.text_secondary)
                .font(type_::LABEL)
                .mt(14.),
        )
        .child(
            col()
                .key("history")
                .grow(1.)
                .min_h(0.)
                .scroll(ScrollSpec::default())
                .child(
                    col()
                        .gap(6.)
                        .w_full()
                        .children(s.chats.iter().enumerate().rev().map(|(i, c)| {
                            let title = c
                                .messages
                                .first()
                                .map_or("New chat", |m| m.content.as_str())
                                .chars()
                                .take(22)
                                .collect::<String>();
                            button(&format!("tab{i}"), &title, false, s.dark, move |s| {
                                s.switch(i)
                            })
                            .fill(if i == s.active {
                                t.control_off
                            } else {
                                t.card
                            })
                        })),
                ),
        );
    if !small || s.history {
        root = root.child(side)
    }
    if small && s.history {
        return root;
    }
    let mut head = row().w_full().items_center().gap(9.);
    if small {
        head = head.child(button("history-toggle", "Chats", false, s.dark, |s| {
            s.history = true
        }))
    }
    head = head
        .child(
            text(if small { "Mygent" } else { "Conversation" })
                .font(type_::LABEL)
                .grow(1.)
                .color(t.text),
        )
        .child(button("settings", "Model", s.settings, s.dark, |s| {
            s.settings = !s.settings
        }));
    let mut body = col()
        .grow(1.)
        .min_w(0.)
        .h_full()
        .padding(if small { 12. } else { 24. })
        .gap(14.)
        .child(head);
    if s.settings {
        if !cfg!(target_arch = "wasm32") {
            let mut options = if width < 440. { col() } else { row() };
            for p in [Provider::Api, Provider::Codex, Provider::Antigravity] {
                options = options.child(button(
                    p.name(),
                    p.name(),
                    s.provider == p,
                    s.dark,
                    move |s| {
                        if p != s.provider {
                            s.model = TextEdit::new("");
                            s.provider = p;
                        }
                    },
                ));
            }
            body = body.child(options.gap(6.));
        }
        body = body.child(
            col()
                .w_full()
                .gap(8.)
                .radius(14.)
                .fill(t.card)
                .padding(14.)
                .child(
                    text(if s.provider==Provider::Api{s.endpoint.clone()}else{format!("{} · Mygent on this device · sends chat history · leave ID empty for default",s.provider.name())})
                        .font(type_::LABEL)
                        .wrap()
                        .color(t.text_secondary),
                )
                .child(
                    text_input(&s.model, type_::BODY)
                        .key("model-name")
                        .w_full()
                        .h(40.)
                        .label("Model ID")
                        .placeholder("Model ID", t.text_secondary)
                        .color(t.text)
                        .on_edit(|s: &mut State| &mut s.model)
                        .on_submit(|s: &mut State, _| s.settings = false),
                ),
        );
    }
    if chat.messages.is_empty() {
        body = body.child(
            col()
                .grow(1.)
                .center()
                .gap(16.)
                .child(row().items_center().gap(4.).children((0..25).map(|i| {
                    let p = (i as f32 - 12.) / 12.;
                    el().key(format!("wave{i}"))
                        .size(4., 7. + 46. * (p * 5.).sin().abs() * (1. - p.abs()))
                        .radius(2.)
                        .fill(oklch(0.72 - 0.09 * p, 0.17, 48. - 18. * p))
                        .motion(motion::SNAPPY)
                })))
                .child(
                    text("What can I help with?")
                        .font(TextStyle::new(if small { 22. } else { 30. }, 650.))
                        .color(t.text),
                ),
        );
    } else {
        body = body.child(
            col()
                .key("messages")
                .grow(1.)
                .min_h(0.)
                .scroll(ScrollSpec { stick_bottom: true })
                .child(
                    col()
                        .gap(16.)
                        .w_full()
                        .children(chat.messages.iter().enumerate().map(|(i, m)| {
                            let user = m.role == "user";
                            col()
                                .key(format!("{}-{}", s.active, i))
                                .w_full()
                                .gap(8.)
                                .padding(14.)
                                .radius(14.)
                                .fill(if user { t.card } else { t.bg })
                                .child(
                                    text(if user { "You" } else { "Mygent" })
                                        .font(type_::LABEL)
                                        .color(if user {
                                            t.text_secondary
                                        } else {
                                            oklch(0.72, 0.17, 42.)
                                        }),
                                )
                                .child(
                                    text(m.content.clone())
                                        .w_full()
                                        .wrap()
                                        .font(type_::BODY)
                                        .color(t.text),
                                )
                        })),
                ),
        );
    }
    if !chat.error.is_empty() {
        body = body.child(text(chat.error.clone()).wrap().color(oklch(0.7, 0.17, 34.)))
    }
    root.child(
        body.child(
            col()
                .key("composer")
                .fill(t.card)
                .radius(18.)
                .padding(14.)
                .gap(10.)
                .w_full()
                .child(
                    text_input(&s.edit, type_::BODY)
                        .key(format!("input{}", s.active))
                        .label("Message")
                        .placeholder("Ask Mygent anything…", t.text_secondary)
                        .color(t.text)
                        .w_full()
                        .min_h(54.)
                        .on_edit(|s: &mut State| &mut s.edit)
                        .on_submit(|s: &mut State, _| s.submit()),
                )
                .child(
                    row()
                        .items_center()
                        .w_full()
                        .gap(10.)
                        .child(
                            text(if s.provider != Provider::Api {
                                format!(
                                    "{} · {}",
                                    s.provider.name(),
                                    if s.model.text.is_empty() {
                                        "Default"
                                    } else {
                                        &s.model.text
                                    }
                                )
                            } else if s.model.text.is_empty() {
                                "Choose a model".into()
                            } else {
                                s.model.text.clone()
                            })
                            .grow(1.)
                            .font(type_::LABEL)
                            .color(t.text_secondary),
                        )
                        .child(button(
                            "send",
                            if chat.pending { "Waiting…" } else { "Send" },
                            true,
                            s.dark,
                            |s| s.submit(),
                        )),
                ),
        ),
    )
}
fn app() -> App<State> {
    let app = App::new(AppSpec::new(
        "Mygent",
        (1024., 720.),
        || unreachable!(),
        view,
    ));
    let handle = app.handle();
    app.init(move || State {
        chats: vec![Chat::default()],
        active: 0,
        edit: TextEdit::new(""),
        model: TextEdit::new(if cfg!(target_arch = "wasm32") {
            "Browser".into()
        } else {
            std::env::var("MYGENT_RUNE_MODEL").unwrap_or_default()
        }),
        handle: handle.clone(),
        dark: true,
        history: false,
        settings: false,
        endpoint: endpoint(),
        provider: Provider::Api,
    })
}
#[cfg_attr(target_arch = "wasm32", wasm_bindgen(start))]
pub fn start() {
    app().run();
}
#[cfg(target_os = "android")]
rune::android_main!(start);
#[cfg(target_os = "ios")]
#[unsafe(no_mangle)]
pub extern "C" fn mygent_create_view() -> *mut std::ffi::c_void {
    rune::ios::view_app(app())
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    #[test]
    fn conversations_keep_drafts_and_isolate_late_results() {
        let mut rt = app().headless_runtime((390., 800.), rune::Env::default());
        rt.frame(0.);
        assert!(rt.find("send").is_some());
        let s = &mut rt.state;
        s.edit = TextEdit::new("draft");
        s.switch(1);
        s.receive(0, Ok("answer".into()));
        assert!(s.chats[1].messages.is_empty());
        s.switch(0);
        assert_eq!(s.edit.text, "draft");
        assert_eq!(s.chats[0].messages[0].content, "answer");
    }
    #[test]
    fn loopback_inference_and_plaintext_remote_rejection() {
        assert!(complete("http://example.invalid", "test", &[]).is_err());
        assert!(complete("https://user:pw@example.invalid", "test", &[]).is_err());
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v1", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = BufReader::new(&stream);
            let mut lines = buf.by_ref().lines();
            assert!(
                lines
                    .next()
                    .unwrap()
                    .unwrap()
                    .starts_with("POST /v1/chat/completions ")
            );
            let mut len = 0;
            for line in lines {
                let line = line.unwrap().to_ascii_lowercase();
                if line.is_empty() {
                    break;
                }
                if let Some(n) = line.strip_prefix("content-length: ") {
                    len = n.parse().unwrap()
                }
            }
            let mut payload = vec![0; len];
            buf.read_exact(&mut payload).unwrap();
            let json: serde_json::Value = serde_json::from_slice(&payload).unwrap();
            assert_eq!(json["messages"][0]["content"], "hello");
            let response = r#"{"choices":[{"message":{"content":"hello back"}}]}"#;
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                response.len(),
                response
            )
            .unwrap();
        });
        let result = complete(
            &url,
            "local",
            &[Message {
                role: "user".into(),
                content: "hello".into(),
            }],
        );
        server.join().unwrap();
        assert_eq!(result.unwrap(), "hello back");
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
#[test]
#[ignore = "Uses two live subscription quotas. Run explicitly with the local Mygent service."]
fn live_accounts() {
    let input = vec![Message {
        role: "user".into(),
        content: "Reply with exactly RUNE_OK".into(),
    }];
    for provider in [Provider::Codex, Provider::Antigravity] {
        let answer = subscription(provider, "", &input).unwrap();
        assert!(
            answer.contains("RUNE_OK"),
            "{} returned unexpected content",
            provider.name()
        );
    }
}
