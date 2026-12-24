//! Short-lived popup reviews bind to the chat, turn, selected model and endpoint.
//! No key, message history, or private endpoint crosses the extension boundary.
use super::*;
use serde_json::{Value, json};

pub(super) struct Review {
    ticket: String,
    turn: budget::Pause,
    index: usize,
    busy: bool,
    model: String,
    endpoint: String,
    provider: Provider,
}

fn action(s: &mut State, id: &str, request: &Value) -> Value {
    let chat = &s.chats[s.active];
    let busy = chat.pending;
    let draft = !s.edit.text.is_empty();
    let ready = !(s.cloud.open
        || s.documents.open
        || s.scripts.open
        || s.devices.open
        || s.profile_editor.open
        || s.library.open
        || s.release_open
        || s.settings
        || s.note_editor.open
        || s.confirm_delete.is_some()
        || s.show_limits
        || s.browser.open
        || s.history);
    #[cfg(target_arch = "wasm32")]
    let ready = ready && s.voice.op.is_none();
    let op = request["op"].as_str().unwrap_or_default();
    if op == "state" {
        s.toolbar = Some(Review {
            ticket: id.to_owned(),
            turn: chat.pause.clone(),
            index: s.active,
            busy,
            model: s.model.text.clone(),
            endpoint: s.endpoint.clone(),
            provider: s.provider,
        });
        let title = if chat.project.is_empty() {
            format!("Mygent · Chat {}", s.active + 1)
        } else {
            format!(
                "{} · Chat {}",
                chat.project.chars().take(72).collect::<String>(),
                s.active + 1
            )
        };
        return json!({"ticket":id,"ready":ready,"title":title,"busy":busy,"draft":draft,"model":s.model.text.chars().take(100).collect::<String>()});
    }
    let stale = json!({"error":"Chat changed. Review Mygent and reopen the popup."});
    let Some(review) = s.toolbar.take() else {
        return stale;
    };
    if request["ticket"] != review.ticket
        || review.index != s.active
        || review.busy != busy
        || !review.turn.same_turn(&chat.pause)
        || review.model != s.model.text
        || review.endpoint != s.endpoint
        || review.provider != s.provider
    {
        return stale;
    }
    match op {
        "stop" if busy => s.cancel_turn(),
        "browser" if ready => s.open_browser(),
        "send" | "draft" if ready && !busy && !draft => {
            let Some(input) = request["text"].as_str().filter(|v| {
                !v.trim().is_empty() && v.encode_utf16().count() <= 4000 && !v.contains('\0')
            }) else {
                return stale;
            };
            s.edit = TextEdit::new(input);
            if op == "send" {
                s.submit();
                if !s.chats[s.active].pending {
                    s.save();
                    return json!({"error":"Saved as a draft. Check the model and chat settings in Mygent."});
                }
            } else {
                s.save()
            }
        }
        _ => return stale,
    }
    json!({"ok":true})
}

#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen(inline_js = r#"
const pending=new Map()
export function watchToolbar(handler){
  if(window!==window.top||location.origin!=='https://clawz1n1n.github.io'||location.pathname!=='/Mygent/rune.html')return
  window.addEventListener('mygent-rune-command',e=>{
    if(typeof e.detail!=='string'||e.detail.length>30000)return
    let data
    try{data=JSON.parse(e.detail)}catch{return}
    if(!data||typeof data.id!=='string'||!/^[a-f0-9-]{36}$/.test(data.id)||pending.has(data.id))return
    pending.set(data.id,performance.now()+1800)
    setTimeout(()=>pending.delete(data.id),2000)
    handler(data.id,e.detail)
  })
}
export function toolbarCurrent(id){
  return location.pathname==='/Mygent/rune.html' && performance.now()<pending.get(id)
}
export function toolbarResult(id,raw){
  pending.delete(id)
  window.dispatchEvent(new CustomEvent('mygent-rune-answer',{detail:JSON.stringify({id,result:JSON.parse(raw)})}))
}
"#)]
extern "C" {
    fn watchToolbar(cb: &Closure<dyn Fn(String, String)>);
    fn toolbarCurrent(id: &str) -> bool;
    fn toolbarResult(id: &str, result: &str);
}

#[cfg(target_arch = "wasm32")]
pub(super) fn listen(handle: AppHandle<State>) {
    let cb = Closure::<dyn Fn(String, String)>::new(move |id: String, raw: String| {
        let Ok(request) = serde_json::from_str::<Value>(&raw) else {
            return;
        };
        handle.update(move |s, _| {
            if toolbarCurrent(&id) {
                let response = action(s, &id, &request);
                toolbarResult(&id, &response.to_string())
            }
        })
    });
    watchToolbar(&cb);
    cb.forget();
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn snapshots_are_one_shot_and_never_overwrite_a_draft() {
        let mut rt = app().headless_runtime((700., 700.), rune::Env::default());
        let s = &mut rt.state;
        let snapshot = json!({"op":"state"});
        let draft = json!({"op":"draft","ticket":"one","text":"from toolbar"});
        s.endpoint = "https://private.example/v1".into();
        let initial = action(s, "one", &snapshot);
        assert!(!initial.to_string().contains("private.example"));
        s.endpoint.clear();
        assert!(action(s, "next", &draft)["error"].is_string());
        action(s, "one", &snapshot);
        assert_eq!(action(s, "next", &draft)["ok"], true);
        assert_eq!(s.edit.text, "from toolbar");
        s.edit = TextEdit::new("");
        assert!(action(s, "next", &draft)["error"].is_string());
        action(s, "one", &snapshot);
        s.edit = TextEdit::new("typed locally");
        assert!(action(s, "next", &draft)["error"].is_string());
        assert_eq!(s.edit.text, "typed locally");
        action(s, "one", &snapshot);
        s.switch(1);
        assert!(action(s, "next", &draft)["error"].is_string());
    }
    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn stopped_provider_reply_cannot_overwrite_a_new_turn() {
        use std::{
            io::{BufRead, BufReader, Read, Write},
            net::TcpListener,
            time::{Duration, Instant},
        };
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut rt = app().headless_runtime((700., 700.), rune::Env::default());
        rt.state.endpoint = format!("http://{}/v1", listener.local_addr().unwrap());
        rt.state.provider = Provider::Api;
        rt.state.model = TextEdit::new("local");
        let wait = Duration::from_secs(10);
        let (notify, started) = std::sync::mpsc::channel();
        let server = std::thread::spawn(move || {
            let next = || {
                let (mut sock, _) = listener.accept().unwrap();
                sock.set_read_timeout(Some(wait)).unwrap();
                let mut r = BufReader::new(&mut sock);
                let mut n = 0;
                for line in r.by_ref().lines() {
                    let line = line.unwrap().to_ascii_lowercase();
                    if line.is_empty() {
                        break;
                    }
                    if let Some(size) = line.strip_prefix("content-length: ") {
                        n = size.parse().unwrap()
                    }
                }
                let mut data = vec![0; n];
                r.read_exact(&mut data).unwrap();
                move |msg: &str| {
                    let body = json!({"choices":[{"message":{"content":msg}}]}).to_string();
                    write!(
                        sock,
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    )
                    .unwrap();
                }
            };
            let mut first = next();
            notify.send(()).unwrap();
            let mut second = next();
            first("stale");
            std::thread::sleep(Duration::from_millis(150));
            second("new answer");
        });
        let send = |s: &mut State, input: &str| {
            action(s, "review", &json!({"op":"state"}));
            assert_eq!(
                action(
                    s,
                    "send",
                    &json!({"op":"send","ticket":"review","text":input})
                )["ok"],
                true
            );
        };
        send(&mut rt.state, "first");
        started.recv_timeout(wait).unwrap();
        rt.state.cancel_turn();
        send(&mut rt.state, "second");
        let start = Instant::now();
        while rt.state.chats[0].pending {
            assert!(start.elapsed() < wait);
            std::thread::sleep(Duration::from_millis(10));
            rt.frame(start.elapsed().as_secs_f64());
        }
        server.join().unwrap();
        rt.frame(start.elapsed().as_secs_f64());
        let chat = &rt.state.chats[0];
        assert_eq!(chat.messages.len(), 4);
        assert_eq!(chat.messages[3].content, "new answer");
        assert!(chat.messages.iter().all(|m| m.content != "stale"));
    }
    #[test]
    fn stop_is_bound_to_one_request() {
        let mut rt = app().headless_runtime((700., 700.), rune::Env::default());
        let s = &mut rt.state;
        s.chats[0].pending = true;
        s.chats[0].messages.push(Message {
            role: "user".into(),
            content: "test".into(),
        });
        let stop = json!({"op":"stop","ticket":"one"});
        let snapshot = json!({"op":"state"});
        action(s, "one", &snapshot);
        s.chats[0].pause = Default::default();
        assert!(action(s, "next", &stop)["error"].is_string());
        let gate = budget::Gate::new(s, 0);
        assert!(s.chats[0].pending);
        action(s, "one", &snapshot);
        assert_eq!(action(s, "next", &stop)["ok"], true);
        assert!(gate.cancelled());
        assert!(!s.chats[0].pending);
        assert_eq!(s.chats[0].messages.len(), 2);
    }
}
