//! Only caller-selected, fixed public origins. Never forward the model's headers or chat.
use serde_json::{Value, json};

pub const SERVERS: [(&str, &str); 4] = [
    ("Microsoft Learn", "https://learn.microsoft.com/api/mcp"),
    ("Cloudflare Docs", "https://docs.mcp.cloudflare.com/mcp"),
    ("Context7", "https://mcp.context7.com/mcp"),
    ("DeepWiki", "https://mcp.deepwiki.com/mcp"),
];
pub const SOURCES: [(&str, &str); 2] = [
    ("obra/superpowers", "skills"),
    ("anthropics/skills", "skills"),
];
pub type Result<T> = std::result::Result<T, String>;
const MAX: u64 = 1024 * 1024;
type Reply = (String, String);

#[cfg(not(target_arch = "wasm32"))]
async fn request(url: &str, body: Option<Value>, sid: &str, version: &str) -> Result<Reply> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .max_redirects(0)
        .timeout_global(Some(std::time::Duration::from_secs(18)))
        .build()
        .into();
    let mut response = if let Some(payload) = body {
        let mut req = agent
            .post(url)
            .header("User-Agent", "Mygent-Rune")
            .header("Accept", "application/json, text/event-stream");
        if !sid.is_empty() {
            req = req.header("Mcp-Session-Id", sid)
        }
        if !version.is_empty() {
            req = req.header("MCP-Protocol-Version", version)
        }
        req.send_json(payload)
    } else {
        agent.get(url).header("User-Agent", "Mygent-Rune").call()
    }
    .map_err(|err| match err {
        ureq::Error::StatusCode(code) => format!("HTTP {code}"),
        _ => "Request failed. Check your connection.".into(),
    })?;
    if !response.status().is_success() {
        return Err("Unexpected HTTP response.".into());
    }
    let id = response
        .headers()
        .get("Mcp-Session-Id")
        .and_then(|h| h.to_str().ok())
        .unwrap_or("")
        .to_owned();
    let body = response
        .body_mut()
        .with_config()
        .limit(MAX)
        .read_to_string()
        .map_err(|_| "Invalid or oversized response.")?;
    Ok((id, body))
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(inline_js = r#"
export async function libraryRequest(url,body,sid,version,max){
 const headers={}
 if(body){headers['Content-Type']='application/json';headers.Accept='application/json, text/event-stream'}
 if(sid)headers['Mcp-Session-Id']=sid
 if(version)headers['MCP-Protocol-Version']=version
 const res=await fetch(url,{method:body?'POST':'GET',body:body||undefined,headers,redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(18000)})
 if(!res.ok)throw Error('HTTP '+res.status)
 const chunks=[],reader=res.body?.getReader()
 let n=0
 while(reader){
  const {done,value}=await reader.read()
  if(done)break
  n+=value.length
  if(n>max){await reader.cancel();throw Error('Too large')}
  chunks.push(value)
 }
 return JSON.stringify([res.headers.get('Mcp-Session-Id')||'',await new Blob(chunks).text()])
}"#)]
extern "C" {
    #[wasm_bindgen(catch,js_name=libraryRequest)]
    async fn library_request(
        url: &str,
        body: &str,
        sid: &str,
        version: &str,
        max: u32,
    ) -> std::result::Result<String, wasm_bindgen::JsValue>;
}
#[cfg(target_arch = "wasm32")]
async fn request(url: &str, body: Option<Value>, sid: &str, version: &str) -> Result<Reply> {
    let body = body.map(|b| b.to_string()).unwrap_or_default();
    let response = library_request(url, &body, sid, version, MAX as u32)
        .await
        .map_err(|_| "Request blocked or unavailable. Check CORS and connection.")?;
    serde_json::from_str(&response).map_err(|_| "Invalid response.".into())
}

// The native transport runs entirely on a worker thread and never yields.
#[cfg(not(target_arch = "wasm32"))]
pub fn blocking<T>(op: impl Future<Output = Result<T>>) -> Result<T> {
    use std::task::{Context, Poll, Waker};
    match std::pin::pin!(op).poll(&mut Context::from_waker(Waker::noop())) {
        Poll::Ready(result) => result,
        Poll::Pending => Err("Unexpected asynchronous native transport.".into()),
    }
}

fn valid(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_-.".contains(&c))
        && !matches!(name, "." | "..")
}
async fn get_json(url: &str) -> Result<Value> {
    let (_, body) = request(url, None, "", "").await?;
    serde_json::from_str(&body).map_err(|_| "Invalid catalog response.".into())
}
pub async fn browse(index: usize) -> Result<(String, Vec<String>)> {
    let (repo, path) = SOURCES[index];
    let api = format!("https://api.github.com/repos/{repo}");
    let commit = get_json(&format!("{api}/commits/HEAD")).await?;
    let rev = commit["sha"]
        .as_str()
        .filter(|s| s.len() == 40 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or("Missing commit ID.")?;
    let items = get_json(&format!("{api}/contents/{path}?ref={rev}")).await?;
    let list = items
        .as_array()
        .ok_or("Invalid skill list.")?
        .iter()
        .filter(|v| v["type"] == "dir")
        .filter_map(|v| v["name"].as_str().filter(|n| valid(n)).map(str::to_string))
        .take(100)
        .collect();
    Ok((rev.to_string(), list))
}
pub async fn preview(index: usize, rev: &str, name: &str) -> Result<String> {
    if !valid(name) || rev.len() != 40 || !rev.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid source.".into());
    }
    let (repo, path) = SOURCES[index];
    let (_, text) = request(
        &format!("https://raw.githubusercontent.com/{repo}/{rev}/{path}/{name}/SKILL.md"),
        None,
        "",
        "",
    )
    .await?;
    if text.trim().is_empty() || text.len() > 65536 || text.contains('\0') {
        return Err("Expected a text skill up to 64 KiB.".into());
    }
    Ok(text)
}

#[derive(Default, Clone)]
pub struct Server {
    pub index: usize,
    id: String,
    version: String,
    pub tools: Vec<Value>,
    seq: u64,
}
fn unpack(raw: &str, id: u64) -> Result<Value> {
    let match_id = |s: &str| {
        serde_json::from_str::<Value>(s)
            .ok()
            .filter(|v| v["jsonrpc"] == "2.0" && v["id"] == id)
    };
    let value = match_id(raw)
        .or_else(|| {
            raw.replace("\r\n", "\n").split("\n\n").find_map(|evt| {
                match_id(
                    &evt.lines()
                        .filter_map(|l| l.strip_prefix("data:"))
                        .collect::<Vec<_>>()
                        .join("\n"),
                )
            })
        })
        .ok_or("Missing matching MCP response.")?;
    if !value["result"].is_object() || !value["error"].is_null() {
        return Err("MCP rejected the request.".into());
    }
    Ok(value["result"].clone())
}
impl Server {
    async fn rpc(&mut self, method: &str, params: Value) -> Result<Value> {
        let mut body = json!({"jsonrpc":"2.0","method":method,"params":params});
        let notification = method == "notifications/initialized";
        if !notification {
            self.seq += 1;
            body["id"] = json!(self.seq)
        }
        let (sid, text) =
            request(SERVERS[self.index].1, Some(body), &self.id, &self.version).await?;
        if method == "initialize" {
            if sid.len() > 1024 || !sid.bytes().all(|c| c.is_ascii_graphic()) {
                return Err("Invalid MCP session.".into());
            }
            self.id = sid;
        }
        if notification {
            Ok(Value::Null)
        } else {
            unpack(&text, self.seq)
        }
    }
    pub async fn connect(index: usize) -> Result<Self> {
        let mut s = Self {
            index,
            ..Default::default()
        };
        let init=s.rpc("initialize",json!({"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"Mygent","version":env!("CARGO_PKG_VERSION")}})).await?;
        s.version = init["protocolVersion"]
            .as_str()
            .filter(|v| matches!(*v, "2025-03-26" | "2025-06-18" | "2025-11-25"))
            .ok_or("Unsupported MCP version.")?
            .into();
        s.rpc("notifications/initialized", json!({})).await?;
        let mut params = json!({});
        for _ in 0..5 {
            let list = s.rpc("tools/list", params).await?;
            let tools = list["tools"].as_array().ok_or("No tool list.")?;
            for tool in tools {
                if tool["name"].as_str().is_some_and(valid)
                    && tool["inputSchema"].is_object()
                    && s.tools.len() < 100
                {
                    s.tools.push(tool.clone());
                }
            }
            let Some(cursor) = list["nextCursor"].as_str().filter(|s| !s.is_empty()) else {
                break;
            };
            params = json!({"cursor":cursor});
        }
        Ok(s)
    }
    pub async fn call(&mut self, i: usize, raw: &str) -> Result<String> {
        let args = serde_json::from_str::<Value>(raw)
            .ok()
            .filter(|v| v.is_object() && raw.len() <= 16384)
            .ok_or("Enter JSON object arguments (up to 16 KiB).")?;
        let name = self.tools.get(i).ok_or("Invalid tool.")?["name"].clone();
        let result = self
            .rpc("tools/call", json!({"name":name,"arguments":args}))
            .await?;
        let text = result["content"]
            .as_array()
            .ok_or("Missing tool content.")?
            .iter()
            .filter_map(|v| v["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n");
        if text.is_empty() {
            return Err("No text returned.".into());
        }
        let label = if result["isError"] == true {
            "Tool error"
        } else {
            "Tool result"
        };
        let mut out: String = text.chars().take(16000).collect();
        if out.len() < text.len() {
            out.push_str("\n[truncated]")
        }
        Ok(format!("{label}\n{out}"))
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    #[test]
    fn match_sse_ids_and_deny_bad_sources() {
        assert!(unpack(r#"{"id":2,"jsonrpc":"2.0","result":{}}"#, 1).is_err());
        let s = ": ping\r\n\r\ndata: {\"id\":4,\"jsonrpc\":\"2.0\",\r\ndata: \"result\":{\"ok\":true}}\r\n\r\n";
        assert_eq!(unpack(s, 4).unwrap()["ok"], true);
        for bad in ["..", "a/b", "a?b", "%2F", "..\u{202e}"] {
            assert!(blocking(preview(0, &"a".repeat(40), bad)).is_err());
        }
    }
    #[test]
    #[ignore = "Reads public GitHub skill sources. No account required."]
    fn public_skill_sources() {
        for (i, name) in ["systematic-debugging", "skill-creator"].iter().enumerate() {
            let (rev, names) = blocking(browse(i)).unwrap();
            assert!(names.iter().any(|n| n == name));
            let text = blocking(preview(i, &rev, name)).unwrap();
            assert!(text.contains(name) && text.len() > 1000);
        }
    }
    #[test]
    #[ignore = "Queries public documentation MCP endpoints with a fixed test query."]
    fn public_documentation_servers() {
        let mut failed = vec![];
        for (i, (name, _)) in SERVERS.iter().enumerate() {
            let result = blocking(async {
                let mut s = Server::connect(i).await?;
                if s.tools.is_empty() {
                    return Err("No tools".into());
                }
                if i == 0 {
                    let idx = s
                        .tools
                        .iter()
                        .position(|t| t["name"] == "microsoft_docs_search")
                        .ok_or("Missing search tool")?;
                    let answer = s.call(idx, r#"{"query":"Rust on Windows"}"#).await?;
                    if !answer.contains("learn.microsoft.com") {
                        return Err("No matching documentation".into());
                    }
                }
                Ok(s.tools.len())
            });
            match result {
                Err(e) => failed.push(format!("{name} {e}")),
                Ok(n) => println!("{name} {n} tools"),
            }
        }
        assert!(failed.is_empty(), "{failed:?}");
    }
}
