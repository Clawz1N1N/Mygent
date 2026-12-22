//! Optional loopback-only bridge for an explicitly enabled desktop session.
//! Never interpolate request data into the node program or command line.
use serde_json::json;
use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::{collections::VecDeque, sync::Mutex};
use tiny_http::{Header, Method, Request, Response};
// A login or profile change must not race an inference request. Queue
// waiting chats as sockets instead of allocating threads for every agent.
struct Pool {
    running: usize,
    exclusive: bool,
    waiting: VecDeque<Request>,
}
impl Pool {
    const fn new() -> Mutex<Self> {
        Mutex::new(Self {
            running: 0,
            exclusive: false,
            waiting: VecDeque::new(),
        })
    }
}
static BUSY: Mutex<Pool> = Pool::new();
static AGY_BUSY: Mutex<Pool> = Pool::new();
static CLAUDE_BUSY: Mutex<Pool> = Pool::new();

struct Slot(&'static Mutex<Pool>);
impl Drop for Slot {
    fn drop(&mut self) {
        let mut pool = self.0.lock().unwrap();
        pool.exclusive = false;
        if let Some(req) = pool.waiting.pop_front() {
            drop(pool);
            process(req, Slot(self.0));
        } else {
            pool.running -= 1;
        }
    }
}
const BRIDGE: &str = concat!(
    include_str!("../../../tools/codex.mjs"),
    include_str!("../../../tools/claude.mjs"),
    include_str!("../../../tools/antigravity.mjs"),
    r#"
let text = '';
for await (const part of process.stdin.setEncoding('utf8')) text += part;
try {
  const action = process.argv[1] || '';
  if(action.startsWith('claude-')){
    console.log(JSON.stringify(await claudePlugin({action:action.slice(7)})));
  } else if(action.startsWith('agy-')){
    console.log(JSON.stringify(await antigravity({action:action.slice(4),prompt:text||undefined,model:process.env.MYGENT_CODEX_MODEL})));
  } else {
  const details = {};
  let system;
  if(text){
    const messages=JSON.parse(text);
    if(messages.length>1&&messages[0].role==='system')system=messages.shift().content;
    text='Answer the last request in this Mygent transcript. Do not run tools.\n'+JSON.stringify(messages);
  }
  const result = process.argv[1] === 'login' ? await loginCodex()
    : await codex({system,includeIdentity:!text,effort:process.env.MYGENT_CODEX_EFFORT,listModels:process.argv[1]==='models',prompt:text || undefined,selection:process.env.MYGENT_CODEX_MODEL,onDetails:data=>Object.assign(details,data)});
  console.log(JSON.stringify({result,...details}));
  }
} catch (e) {
  console.log(JSON.stringify(bridgeFailure(e)));
}
"#
);
fn execute(
    input: &[u8],
    action: &str,
    selection: Option<&str>,
    effort: Option<&str>,
) -> std::io::Result<String> {
    let mut cmd = Command::new("node");
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000);
    cmd.args(["--input-type=module", "-e", BRIDGE]);
    cmd.env_remove("MYGENT_CODEX_MODEL");
    cmd.env_remove("MYGENT_CODEX_EFFORT");
    if let Some(level) = effort {
        cmd.env("MYGENT_CODEX_EFFORT", level);
    }
    if let Some(model) = selection {
        cmd.env("MYGENT_CODEX_MODEL", model);
    }
    if !action.is_empty() {
        cmd.arg(action);
    }
    let mut child = cmd
        .env_remove("NODE_OPTIONS")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let write = child.stdin.take().unwrap().write_all(input);
    let result = child.wait_with_output()?;
    write?;
    let data = serde_json::from_slice::<serde_json::Value>(&result.stdout)?;
    Ok(data.to_string())
}
fn send(req: Request, body: String) {
    let _ = req.respond(
        Response::from_string(body)
            .with_header(Header::from_bytes("Content-Type", "application/json").unwrap())
            .with_header(Header::from_bytes("Cache-Control", "no-store").unwrap())
            .with_header(
                Header::from_bytes("Cross-Origin-Resource-Policy", "same-origin").unwrap(),
            ),
    );
}
pub fn handle(req: Request, addr: &str) {
    let has = |name: &'static str, value: &str| {
        req.headers()
            .iter()
            .any(|h| h.field.equiv(name) && h.value.as_str() == value)
    };
    if !has("X-Mygent-Client", "desktop-v1")
        || !has("Origin", &format!("http://{addr}"))
        || !matches!(req.method(), Method::Post)
        || !has("Content-Type", "application/json")
    {
        let _ = req.respond(Response::empty(403));
        return;
    }
    if req.url() == "/bridge/available" {
        send(req, json!({"codex":true}).to_string());
        return;
    }
    if !matches!(
        req.url(),
        "/bridge/codex"
            | "/bridge/status"
            | "/bridge/login"
            | "/bridge/codex-models"
            | "/bridge/agy-login"
            | "/bridge/agy-models"
            | "/bridge/agy-status"
            | "/bridge/agy-chat"
            | "/bridge/claude-open"
            | "/bridge/claude-status"
    ) || req.body_length().is_none_or(|n| n > 524288)
    {
        let _ = req.respond(Response::empty(400));
        return;
    }
    let lock = if req.url().starts_with("/bridge/agy-") {
        &AGY_BUSY
    } else if req.url().starts_with("/bridge/claude-") {
        &CLAUDE_BUSY
    } else {
        &BUSY
    };
    let shared = matches!(
        req.url(),
        "/bridge/codex" | "/bridge/agy-chat" | "/bridge/status"
    ) || req.url().ends_with("-status")
        || req.url().ends_with("-models");
    let mut pool = lock.lock().unwrap();
    if pool.exclusive || (!shared && pool.running > 0) {
        drop(pool);
        let _ = req.respond(Response::empty(409));
        return;
    }
    if shared
        && pool.running
            >= std::thread::available_parallelism()
                .map(usize::from)
                .unwrap_or(1)
    {
        pool.waiting.push_back(req);
        return;
    }
    pool.running += 1;
    pool.exclusive = !shared;
    drop(pool);
    process(req, Slot(lock));
}

fn process(mut req: Request, release: Slot) {
    let _=std::thread::Builder::new().spawn(move || {
        let mut input = Vec::new();
        if req
            .as_reader()
            .take(524289)
            .read_to_end(&mut input)
            .is_err()
            || input.len() > 524288
        {
            drop(release);
            let _ = req.respond(Response::empty(400));
            return;
        }
        let action = match req.url() {
            "/bridge/login" => "login",
            "/bridge/codex-models" => "models",
            "/bridge/agy-login" => "agy-login",
            "/bridge/agy-models" => "agy-models",
            "/bridge/agy-status" => "agy-status",
            "/bridge/agy-chat" => "agy-chat",
            "/bridge/claude-open" => "claude-open",
            "/bridge/claude-status" => "claude-status",
            _ => "",
        };
        let selection = req
            .headers()
            .iter()
            .find(|h| h.field.equiv("X-Mygent-Model"))
            .map(|h| h.value.as_str().to_owned());
        let effort = req
            .headers()
            .iter()
            .find(|h| h.field.equiv("X-Mygent-Effort"))
            .map(|h| h.value.as_str().to_owned());
        if effort.as_deref().is_some_and(|level| {
            req.url() != "/bridge/codex"
                || selection.is_none()
                || !matches!(
                    level,
                    "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"
                )
        }) {
            drop(release);
            let _ = req.respond(Response::empty(400));
            return;
        }
        if selection.as_ref().is_some_and(|id| {
            id.len() > 120
                || !id.starts_with(|c: char| c.is_ascii_alphanumeric())
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._:/+-".contains(&b))
        }) {
            drop(release);
            let _ = req.respond(Response::empty(400));
            return;
        }
        let chat = matches!(req.url(), "/bridge/codex" | "/bridge/agy-chat");
        if !chat && (selection.is_some() || input != b"{}") {
            drop(release);
            let _ = req.respond(Response::empty(400));
            return;
        }
        if !chat {
            input.clear()
        } else if !serde_json::from_slice::<Vec<serde_json::Value>>(&input).is_ok_and(|v| {
            !v.is_empty()
                && v.iter().all(|m| {
                    m["content"].is_string()
                        && matches!(m["role"].as_str(), Some("user" | "assistant" | "system"))
                })
        }) {
            drop(release);
            let _ = req.respond(Response::empty(400));
            return;
        } else if action == "agy-chat" {
            let mut prompt=b"Use this JSON transcript as input. Reply to its last user message. Never run tools.\n".to_vec();
            prompt.append(&mut input);
            input = prompt;
        }
        let output = execute(&input, action, selection.as_deref(), effort.as_deref())
            .unwrap_or_else(|_| {
                json!({"error":"Перевірте встановлення Node.js і Codex CLI"}).to_string()
            });
        // The next request can arrive as soon as the client sees the response.
        drop(release);
        send(req, output);
    });
}
