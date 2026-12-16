//! Optional loopback-only bridge for an explicitly enabled desktop session.
//! Never interpolate request data into the node program or command line.
use serde_json::json;
use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use tiny_http::{Header, Method, Request, Response};
static BUSY: AtomicBool = AtomicBool::new(false);
const BRIDGE: &str = concat!(
    include_str!("../../../tools/codex.mjs"),
    r#"
let text = '';
for await (const part of process.stdin.setEncoding('utf8')) text += part;
try {
  const details = {};
  const result = process.argv[1] === 'login' ? await loginCodex()
    : await codex({prompt:text || undefined,selection:process.env.MYGENT_CODEX_MODEL,onDetails:data=>Object.assign(details,data)});
  console.log(JSON.stringify({result,...details}));
} catch (e) {
  console.log(JSON.stringify(bridgeFailure(e)));
}
"#
);
fn execute(input: &[u8], login: bool, selection: Option<&str>) -> std::io::Result<String> {
    let mut cmd = Command::new("node");
    cmd.args(["--input-type=module", "-e", BRIDGE]);
    cmd.env_remove("MYGENT_CODEX_MODEL");
    if let Some(model) = selection {
        cmd.env("MYGENT_CODEX_MODEL", model);
    }
    if login {
        cmd.arg("login");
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
pub fn handle(mut req: Request, addr: &str) {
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
        "/bridge/codex" | "/bridge/status" | "/bridge/login"
    ) || req.body_length().is_none_or(|n| n > 524288)
    {
        let _ = req.respond(Response::empty(400));
        return;
    }
    if BUSY.swap(true, Ordering::Acquire) {
        let _ = req.respond(Response::empty(409));
        return;
    }
    std::thread::spawn(move || {
        struct Release;
        impl Drop for Release {
            fn drop(&mut self) {
                BUSY.store(false, Ordering::Release);
            }
        }
        let _release = Release;
        let mut input = Vec::new();
        if req
            .as_reader()
            .take(524289)
            .read_to_end(&mut input)
            .is_err()
            || input.len() > 524288
        {
            let _ = req.respond(Response::empty(400));
            return;
        }
        let login = req.url() == "/bridge/login";
        let selection = req
            .headers()
            .iter()
            .find(|h| h.field.equiv("X-Mygent-Model"))
            .map(|h| h.value.as_str().to_owned());
        if selection.as_ref().is_some_and(|id| {
            id.len() > 120
                || !id.starts_with(|c: char| c.is_ascii_alphanumeric())
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._:/+-".contains(&b))
        }) {
            let _ = req.respond(Response::empty(400));
            return;
        }
        if login && input != b"{}" {
            let _ = req.respond(Response::empty(400));
            return;
        }
        if login || req.url() == "/bridge/status" {
            input.clear()
        } else if !serde_json::from_slice::<Vec<serde_json::Value>>(&input).is_ok_and(|v| {
            !v.is_empty()
                && v.iter().all(|m| {
                    m["content"].is_string()
                        && matches!(m["role"].as_str(), Some("user" | "assistant" | "system"))
                })
        }) {
            let _ = req.respond(Response::empty(400));
            return;
        } else {
            let mut prompt=b"Use this JSON transcript as input. Reply to its last user message. Never run tools.\n".to_vec();
            prompt.append(&mut input);
            input = prompt;
        }
        send(
            req,
            execute(&input, login, selection.as_deref()).unwrap_or_else(|_| {
                json!({"error":"Перевірте встановлення Node.js і Codex CLI"}).to_string()
            }),
        );
    });
}
