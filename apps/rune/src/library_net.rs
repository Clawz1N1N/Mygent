//! Caller-selected origins. No redirects. Never forward the model's headers or chat.
use serde_json::{Value, json};
#[path = "portable.rs"]
pub mod portable;
use portable::kind;
fn limit(url: &str) -> u64 {
    if url.starts_with("https://api.github.com/repos/") && url.contains("/git/trees/") {
        8 * MAX
    } else {
        MAX
    }
}

pub const SERVERS: [(&str, &str); 4] = [
    ("Microsoft Learn", "https://learn.microsoft.com/api/mcp"),
    ("Cloudflare Docs", "https://docs.mcp.cloudflare.com/mcp"),
    ("Context7", "https://mcp.context7.com/mcp"),
    ("DeepWiki", "https://mcp.deepwiki.com/mcp"),
];
pub const SOURCES: [&str; 4] = [
    "obra/superpowers",
    "anthropics/skills",
    "openai/plugins",
    "anthropics/claude-plugins-official",
];
pub const MARKETS: &[(&str, &str)] = &[
    ("Claude Code", "claude-code-plugin"),
    ("Codex", "codex-plugin"),
    ("OpenCode", "opencode-plugin"),
    ("Pi", "pi-package"),
    ("Kiro", "kiro-cli"),
    ("Amazon Q", "amazon-q-cli"),
    ("Kilo Code", "kilocode"),
    ("Hermes", "hermes-agent"),
    ("Cursor", "cursor-plugin"),
    ("Cline", "cline"),
    ("Continue", "continue-dev"),
    ("Gemini", "gemini-cli-extension"),
    ("Antigravity", "antigravity-skills"),
    ("Agent Skills", "agent-skills"),
];
pub type Result<T> = std::result::Result<T, String>;
const MAX: u64 = 1024 * 1024;
type Reply = (String, String);

fn http_error(code: u16, retry: &str, reset: &str, remaining: &str, now: u64) -> String {
    if matches!(code, 403 | 429) {
        let seconds = retry.parse::<u64>().ok().filter(|n| *n > 0).or_else(|| {
            if remaining != "0" {
                return None;
            }
            reset.parse::<u64>().ok()?.checked_sub(now)
        });
        if let Some(n @ 1..=86400) = seconds {
            return format!("HTTP {code} · Retry in {n} seconds.");
        }
    }
    format!("HTTP {code}")
}

#[cfg(not(target_arch = "wasm32"))]
async fn request(url: &str, body: Option<Value>, sid: &str, version: &str) -> Result<Reply> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .max_redirects(0)
        .http_status_as_error(false)
        .timeout_global(Some(std::time::Duration::from_secs(18)))
        .build()
        .into();
    let expected = body.as_ref().and_then(|b| b["id"].as_u64());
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
        _ => NATIVE_UNAVAILABLE.into(),
    })?;
    if response.status().is_redirection() && url.starts_with("https://api.github.com/repos/") {
        return Err("GitHub redirected this repository. Verify its current owner and submit the new URL for review. The installed copy is unchanged.".into());
    }
    if !response.status().is_success() {
        let h = |key: &str| {
            response
                .headers()
                .get(key)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
        };
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        return Err(http_error(
            response.status().as_u16(),
            h("retry-after"),
            h("x-ratelimit-reset"),
            h("x-ratelimit-remaining"),
            now,
        ));
    }
    let id = response
        .headers()
        .get("Mcp-Session-Id")
        .and_then(|h| h.to_str().ok())
        .unwrap_or("")
        .to_owned();
    // Many MCP servers leave the event stream open for later notifications.
    // Stop at the reply for this request rather than waiting for EOF.
    if let Some(expected) = expected
        && response
            .headers()
            .get("Content-Type")
            .and_then(|h| h.to_str().ok())
            .is_some_and(|s| {
                s.split(';')
                    .next()
                    .unwrap_or("")
                    .trim()
                    .eq_ignore_ascii_case("text/event-stream")
            })
    {
        use std::io::{BufRead, BufReader};
        let reader = BufReader::new(response.body_mut().with_config().limit(MAX).reader());
        let mut event = String::new();
        for line in reader.lines() {
            let line = line.map_err(|_| "Invalid or oversized MCP stream.")?;
            if line.is_empty() {
                if serde_json::from_str::<Value>(&event)
                    .is_ok_and(|v| v["id"] == expected && v["jsonrpc"] == "2.0")
                {
                    return Ok((id, event));
                }
                event.clear();
            } else if let Some(part) = line.strip_prefix("data:") {
                event.push_str(part);
                event.push('\n');
            }
        }
        return Ok((id, event));
    }
    let body = response
        .body_mut()
        .with_config()
        .limit(limit(url))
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
 const github=!body&&url.startsWith('https://api.github.com/repos/')
 const res=await fetch(url,{method:body?'POST':'GET',body:body||undefined,headers,redirect:github?'manual':'error',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(18000)})
 if(github&&(res.type==='opaqueredirect'||(res.status>=300&&res.status<400)))throw 'repository-redirect'
 if(!res.ok)throw JSON.stringify([res.status,...['retry-after','x-ratelimit-reset','x-ratelimit-remaining'].map(k=>res.headers.get(k)||''),Math.floor(Date.now()/1000)])
 const chunks=[],reader=res.body?.getReader()
 const id=body?JSON.parse(body).id:null
 const decoder=Number.isSafeInteger(id)&&/^text\/event-stream(?:;|\s|$)/i.test(res.headers.get('content-type')||'')?new TextDecoder():null
 let pending='',data=''
 let n=0
 while(reader){
  const {done,value}=await reader.read()
  if(done)break
  n+=value.length
  if(n>max){await reader.cancel();throw Error('Too large')}
  if(!decoder){chunks.push(value);continue}
  const lines=(pending+decoder.decode(value,{stream:true})).split('\n')
  pending=lines.pop()
  for(const raw of lines){
   const line=raw.replace(/\r$/,'')
   if(line.startsWith('data:'))data+=line.slice(5)+'\n'
   if(!line){
    let v
    try{v=JSON.parse(data)}catch{}
    if(v?.jsonrpc==='2.0'&&v.id===id){
     reader.cancel().catch(()=>{})
     return JSON.stringify([res.headers.get('Mcp-Session-Id')||'',data])
    }
    data=''
   }
  }
 }
 if(decoder)chunks.push(data+(pending.startsWith('data:')?pending.slice(5):''))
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
    let response = library_request(url, &body, sid, version, limit(url) as u32)
        .await
        .map_err(|e| if e.as_string().as_deref()==Some("repository-redirect"){
            "GitHub redirected this repository. Verify its current owner and submit the new URL for review. The installed copy is unchanged.".into()
        }else if let Ok((code,retry,reset,left,now)) = serde_json::from_str::<(u16,String,String,String,u64)>(&e.as_string().unwrap_or_default()) {
            http_error(code,&retry,&reset,&left,now)
        }else{WEB_UNAVAILABLE.into()})?;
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
async fn github(url: &str) -> Result<String> {
    request(url, None, "", "")
        .await
        .map(|(_, body)| body)
        .map_err(|e| match e.as_str() {
            "HTTP 403" | "HTTP 429" => {
                "GitHub refused the request or its public rate limit was reached. Retry later."
                    .into()
            }
            "HTTP 404" => {
                "Repository or skill no longer available. Your saved copy is unchanged.".into()
            }
            _ => e,
        })
}
async fn get_json(url: &str) -> Result<Value> {
    let body = github(url).await?;
    serde_json::from_str(&body).map_err(|_| "Invalid catalog response.".into())
}
fn repo_ok(repo: &str) -> bool {
    repo.split_once('/')
        .is_some_and(|(owner, name)| valid(owner) && valid(name))
}
fn sha_ok(id: &str) -> bool {
    id.len() == 40 && id.bytes().all(|b| b.is_ascii_hexdigit())
}
pub fn repository(value: &str) -> Result<String> {
    let raw = value.trim().trim_end_matches('/');
    let raw = raw.strip_prefix("https://github.com/").unwrap_or(raw);
    let raw = raw.strip_suffix(".git").unwrap_or(raw);
    repo_ok(raw)
        .then(|| raw.to_owned())
        .ok_or_else(|| "Enter owner/repository or a public GitHub repository URL.".into())
}
pub struct Topic {
    pub tag: &'static str,
    pub page: u64,
    pub more: bool,
    pub incomplete: bool,
    pub repos: Vec<String>,
}
const PAGE: u64 = 20;
fn topics(tag: &'static str, page: u64, data: &Value) -> Result<Topic> {
    let total = data["total_count"]
        .as_u64()
        .ok_or("Missing repository count.")?;
    let mut repos = Vec::new();
    for item in data["items"]
        .as_array()
        .ok_or("Missing repository list.")?
        .iter()
        .take(PAGE as usize)
    {
        if let Some(name) = item["full_name"].as_str().filter(|s| repo_ok(s))
            && item["private"] == false
            && item["disabled"] != true
            && item["archived"] != true
            && item["topics"]
                .as_array()
                .is_some_and(|t| t.iter().any(|v| v == tag))
            && !repos.iter().any(|n: &String| n.eq_ignore_ascii_case(name))
        {
            repos.push(name.to_owned());
        }
    }
    Ok(Topic {
        tag,
        page,
        more: page * PAGE < total.min(1000),
        incomplete: total > 1000 || data["incomplete_results"] == true,
        repos,
    })
}
pub async fn discover(tag: &'static str, page: u64) -> Result<Topic> {
    if tag != "mygent" && !MARKETS.iter().any(|&(_, allowed)| allowed == tag) {
        return Err("Unknown catalog.".into());
    }
    if !(1..=1000 / PAGE).contains(&page) {
        return Err("Invalid GitHub page.".into());
    }
    let url = format!(
        "https://api.github.com/search/repositories?q=topic%3A{tag}+is%3Apublic+archived%3Afalse&sort=stars&per_page={PAGE}&page={page}"
    );
    topics(tag, page, &get_json(&url).await?)
}

pub struct Catalog {
    pub repo: String,
    pub revision: String,
    pub paths: Vec<String>,
    pub scripts: Vec<String>,
}
impl Catalog {
    pub fn script_url(&self, i: usize) -> Option<String> {
        let path = self.scripts.get(i)?;
        if !sha_ok(&self.revision) || !repo_ok(&self.repo) || !script_file(path) {
            return None;
        }
        Some(format!(
            "https://github.com/{}/blob/{}/{path}",
            self.repo, self.revision
        ))
    }
}
fn script_file(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or_default();
    path.len() <= 512
        && name.len() <= 100
        && !name.starts_with('.')
        && path
            .split('/')
            .all(|v| valid(v) && !matches!(v, ".git" | "node_modules" | "vendor"))
        && !name.ends_with(".d.ts")
        && matches!(
            name.rsplit_once('.'),
            Some((_, "js" | "ts" | "mjs" | "cjs" | "py"))
        )
}
fn paths(tree: &Value) -> Result<(Vec<String>, Vec<String>)> {
    if tree["truncated"] != false {
        return Err("GitHub returned an incomplete repository tree.".into());
    }
    let mut files = Vec::new();
    let mut scripts = Vec::new();
    for entry in tree["tree"]
        .as_array()
        .ok_or("Invalid repository tree.")?
        .iter()
        .filter(|v| v["type"] == "blob" && (v["mode"] == "100644" || v["mode"] == "100755"))
    {
        let (Some(size), Some(path)) = (entry["size"].as_u64(), entry["path"].as_str()) else {
            continue;
        };
        if (1..=65536).contains(&size) && kind(path).is_some() {
            files.push(path.to_owned());
        } else if (1..=131072).contains(&size) && script_file(path) {
            scripts.push(path.to_owned());
        }
    }
    files.sort();
    files.dedup();
    scripts.sort();
    scripts.dedup();
    if files.is_empty() && scripts.is_empty() {
        return Err(
            "No instructions or manifests up to 64 KiB, or script candidates up to 128 KiB.".into(),
        );
    }
    Ok((files, scripts))
}
pub async fn browse(repo: String) -> Result<Catalog> {
    if !repo_ok(&repo) {
        return Err("Invalid repository.".into());
    }
    let api = format!("https://api.github.com/repos/{repo}");
    let commits = get_json(&format!("{api}/commits?per_page=1")).await?;
    let commit = &commits[0];
    let revision = commit["sha"]
        .as_str()
        .filter(|s| sha_ok(s))
        .ok_or("Missing commit ID.")?;
    let tree = commit["commit"]["tree"]["sha"]
        .as_str()
        .filter(|s| sha_ok(s))
        .ok_or("Missing tree ID.")?;
    let files = get_json(&format!("{api}/git/trees/{tree}?recursive=1")).await?;
    let (paths, scripts) = paths(&files)?;
    Ok(Catalog {
        repo,
        revision: revision.into(),
        paths,
        scripts,
    })
}
pub(super) fn script_path(raw: &str) -> Result<(String, String, String)> {
    let bad = "Use a public GitHub file URL with a simple branch or commit and a JS, TS or Python filename.";
    let raw = raw.trim();
    let blob = raw.strip_prefix("https://github.com/");
    let path = blob
        .or_else(|| raw.strip_prefix("https://raw.githubusercontent.com/"))
        .ok_or(bad)?;
    let mut parts = path.split('/');
    let repo = format!("{}/{}", parts.next().ok_or(bad)?, parts.next().ok_or(bad)?);
    if blob.is_some() && parts.next() != Some("blob") {
        return Err(bad.into());
    }
    let reference = parts.next().ok_or(bad)?;
    let path = parts.collect::<Vec<_>>().join("/");
    if !repo_ok(&repo) || !valid(reference) || !script_file(&path) {
        return Err(bad.into());
    }
    Ok((repo, reference.into(), path))
}
const NATIVE_UNAVAILABLE: &str = "Request failed. Check your connection.";
const WEB_UNAVAILABLE: &str = "Request blocked or unavailable. Check CORS and connection.";

fn decode_contents(value: &Value, path: &str) -> Result<String> {
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    let invalid = "Invalid GitHub file response.";
    if value["type"] != "file"
        || value["encoding"] != "base64"
        || value["path"] != path
        || !value["target"].is_null()
        || !value["submodule_git_url"].is_null()
        || !matches!(value["size"].as_u64(), Some(1..=131072))
    {
        return Err(invalid.into());
    }
    let data = value["content"]
        .as_str()
        .ok_or(invalid)?
        .replace(['\r', '\n'], "");
    let bytes = STANDARD.decode(data).map_err(|_| invalid)?;
    if value["size"] != bytes.len() as u64 {
        return Err(invalid.into());
    }
    String::from_utf8(bytes).map_err(|_| invalid.into())
}
async fn read_pinned(repo: &str, rev: &str, path: &str) -> Result<String> {
    let raw = format!("https://raw.githubusercontent.com/{repo}/{rev}/{path}");
    match github(&raw).await {
        Err(e)
            if matches!(
                e.as_str(),
                NATIVE_UNAVAILABLE
                    | WEB_UNAVAILABLE
                    | "HTTP 500"
                    | "HTTP 502"
                    | "HTTP 503"
                    | "HTTP 504"
            ) =>
        {
            // Only retry an idempotent public read at the very same revision.
            let api = format!("https://api.github.com/repos/{repo}/contents/{path}?ref={rev}");
            decode_contents(&get_json(&api).await?, path)
        }
        response => response,
    }
}
#[test]
fn fallback_requires_the_same_file_and_exact_size() {
    let path = "a/tool.py";
    let sample =
        json!({"type":"file","encoding":"base64","path":path,"size":3,"content":"YW\nJj\n"});
    assert_eq!(decode_contents(&sample, path).unwrap(), "abc");
    for (k, v) in [
        ("path", json!("b/tool.py")),
        ("size", json!(4)),
        ("size", json!(131073)),
        ("type", json!("symlink")),
        ("content", json!("abc!")),
        ("target", json!("other")),
        ("encoding", json!("none")),
    ] {
        let mut value = sample.clone();
        value[k] = v;
        assert!(decode_contents(&value, path).is_err());
    }
}
pub async fn script(raw: &str) -> Result<(String, String, String)> {
    let (repo, mut rev, path) = script_path(raw)?;
    if !sha_ok(&rev) {
        let commit = get_json(&format!(
            "https://api.github.com/repos/{repo}/commits/{rev}"
        ))
        .await?;
        rev = commit["sha"]
            .as_str()
            .filter(|s| sha_ok(s))
            .ok_or("Missing commit ID.")?
            .to_owned();
    }
    let content = read_pinned(&repo, &rev, &path).await?;
    Ok((
        path.rsplit('/').next().unwrap().into(),
        content,
        format!("{repo} · {rev}\n{path}"),
    ))
}
#[cfg(test)]
#[test]
fn script_paths_are_public_files_only() {
    assert!(script_path("https://github.com/owner/repo/blob/main/demo/test.ts").is_ok());
    for v in [
        "https://github.com/owner/repo/blob/main/demo/../test.ts",
        "https://github.com/owner/repo/blob/main/demo/test.py?token=x",
        "https://github.com/owner/repo/blob/main/.env",
        "https://raw.githubusercontent.com/owner/repo/main/%2f.ts",
        "https://github.com.example/owner/repo/blob/main/test.ts",
    ] {
        assert!(script_path(v).is_err())
    }
}
pub async fn preview(repo: &str, rev: &str, path: &str) -> Result<String> {
    if !repo_ok(repo) || kind(path).is_none() || !sha_ok(rev) {
        return Err("Invalid source.".into());
    }
    let text = read_pinned(repo, rev, path).await?;
    if text.trim().is_empty() || text.len() > 65536 || text.contains('\0') {
        return Err("Expected a text file up to 64 KiB.".into());
    }
    Ok(text)
}

#[derive(Default, Clone)]
pub struct Server {
    pub name: String,
    pub url: String,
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
// Never present a truncated tool list as a complete capability check.
#[derive(Default)]
struct ToolPages {
    seen: std::collections::HashSet<String>,
    names: std::collections::HashSet<String>,
    bytes: u64,
}
impl ToolPages {
    fn append(&mut self, mut page: Value, tools: &mut Vec<Value>) -> Result<Option<String>> {
        self.bytes += page.to_string().len() as u64;
        if self.bytes > 8 * MAX {
            return Err("MCP catalogue exceeds the 8 MiB discovery budget.".into());
        }
        let next = match &page["nextCursor"] {
            Value::Null => None,
            Value::String(c) if c.is_empty() => None,
            Value::String(c) if c.len() <= 8192 && self.seen.insert(c.clone()) => Some(c.clone()),
            _ => return Err("Invalid or repeated MCP cursor.".into()),
        };
        let items = page["tools"].as_array_mut().ok_or("No tool list.")?;
        for tool in items.drain(..) {
            if let Some(name) = tool["name"].as_str().filter(|v| valid(v))
                && tool["inputSchema"].is_object()
            {
                if !self.names.insert(name.to_owned()) {
                    return Err("Ambiguous MCP tool name.".into());
                }
                tools.push(tool);
            }
        }
        Ok(next)
    }
}
#[test]
fn mcp_discovery_reads_large_catalogues_and_rejects_cycles() {
    let mut pages = ToolPages::default();
    let mut tools = vec![];
    for i in 0..8 {
        let batch = (0..20)
            .map(|n| json!({"name":format!("op_{}",i*20+n),"inputSchema":{}}))
            .collect::<Vec<_>>();
        let cursor = pages
            .append(
                json!({"tools":batch,"nextCursor":i.to_string()}),
                &mut tools,
            )
            .unwrap();
        assert_eq!(cursor, Some(i.to_string()));
    }
    assert_eq!(tools.len(), 160);
    assert!(
        pages
            .append(json!({"tools":[],"nextCursor":"2"}), &mut tools)
            .is_err()
    );
    assert!(
        pages
            .append(
                json!({"tools":[{"name":"op_0","inputSchema":{}}]}),
                &mut tools
            )
            .is_err()
    );
    pages.bytes = 8 * MAX;
    assert!(pages.append(json!({"tools":[]}), &mut tools).is_err());
}
impl Server {
    async fn rpc(&mut self, method: &str, params: Value) -> Result<Value> {
        let mut body = json!({"jsonrpc":"2.0","method":method,"params":params});
        let notification = method == "notifications/initialized";
        if !notification {
            self.seq += 1;
            body["id"] = json!(self.seq)
        }
        let (sid, text) = request(&self.url, Some(body), &self.id, &self.version).await?;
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
        let (name, url) = SERVERS.get(index).ok_or("Invalid MCP server.")?;
        Self::custom(name, url).await
    }
    pub async fn custom(name: &str, address: &str) -> Result<Self> {
        let endpoint = super::library::mcp::Endpoint::new(name, address)?;
        let mut s = Self {
            name: endpoint.name,
            url: endpoint.url,
            ..Default::default()
        };
        let init=s.rpc("initialize",json!({"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"Mygent","version":env!("CARGO_PKG_VERSION")}})).await?;
        s.version = init["protocolVersion"]
            .as_str()
            .filter(|v| matches!(*v, "2025-03-26" | "2025-06-18" | "2025-11-25"))
            .ok_or("Unsupported MCP version.")?
            .into();
        s.rpc("notifications/initialized", json!({})).await?;
        #[cfg(target_arch = "wasm32")]
        #[wasm_bindgen::prelude::wasm_bindgen]
        extern "C" {
            #[wasm_bindgen(js_namespace=performance,js_name=now)]
            fn clock() -> f64;
        }
        #[cfg(target_arch = "wasm32")]
        let started = clock();
        #[cfg(not(target_arch = "wasm32"))]
        let started = std::time::Instant::now();
        let mut pages = ToolPages::default();
        let mut params = json!({});
        loop {
            #[cfg(target_arch = "wasm32")]
            let expired = clock() - started > 60000.;
            #[cfg(not(target_arch = "wasm32"))]
            let expired = started.elapsed().as_secs() >= 60;
            if expired {
                return Err("MCP tool discovery timed out.".into());
            }
            let list = s.rpc("tools/list", params).await?;
            let Some(cursor) = pages.append(list, &mut s.tools)? else {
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
    fn quota_guidance_requires_a_real_delay() {
        assert_eq!(
            http_error(429, "5", "200", "0", 100),
            "HTTP 429 · Retry in 5 seconds."
        );
        assert_eq!(
            http_error(403, "", "120", "0", 100),
            "HTTP 403 · Retry in 20 seconds."
        );
        for (code, reset, left) in [
            (403, "120", "1"),
            (429, "99", "0"),
            (404, "120", "0"),
            (403, "bad", "0"),
        ] {
            assert_eq!(
                http_error(code, "", reset, left, 100),
                format!("HTTP {code}")
            );
        }
    }
    #[test]
    fn match_sse_ids_and_deny_bad_sources() {
        assert!(unpack(r#"{"id":2,"jsonrpc":"2.0","result":{}}"#, 1).is_err());
        let s = ": ping\r\n\r\ndata: {\"id\":4,\"jsonrpc\":\"2.0\",\r\ndata: \"result\":{\"ok\":true}}\r\n\r\n";
        assert_eq!(unpack(s, 4).unwrap()["ok"], true);
        for bad in ["..", "a/b", "a?b", "%2F", "..\u{202e}"] {
            assert!(blocking(preview(SOURCES[0], &"a".repeat(40), bad)).is_err());
        }
    }
    #[test]
    fn market_topics_match_web_and_exclude_unrelated_or_archived_sources() {
        let web = include_str!("../../web/market-sources.js");
        for &(label, tag) in MARKETS {
            assert!(web.contains(&format!("'{label}','{tag}'")));
            let data = json!({"total_count":3,"items":[
                {"full_name":"org/live","private":false,"topics":[tag]},
                {"full_name":"org/wrong","private":false,"topics":["mygent"]},
                {"full_name":"org/archived","archived":true,"private":false,"topics":[tag]}
            ]});
            let page = topics(tag, 1, &data).unwrap();
            assert_eq!(page.tag, tag);
            assert_eq!(page.repos, ["org/live"]);
        }
        assert!(blocking(discover("agent-skills+is:private", 1)).is_err());
    }
    #[test]
    #[ignore = "Browse official plugin repositories and read portable manifests"]
    fn live_official_markets() {
        for (repo, family) in [
            ("openai/plugins", ".codex-plugin"),
            ("anthropics/claude-plugins-official", ".claude-plugin"),
        ] {
            let catalog =
                blocking(browse(repo.to_owned())).unwrap_or_else(|e| panic!("{repo}: {e}"));
            let suffix = format!("{family}/plugin.json");
            let manifest = catalog
                .paths
                .iter()
                .find(|path| path.ends_with(&suffix))
                .unwrap();
            let text = blocking(preview(repo, &catalog.revision, manifest)).unwrap();
            let metadata: Value = serde_json::from_str(&text).unwrap();
            assert!(
                metadata["name"]
                    .as_str()
                    .is_some_and(|name| !name.is_empty())
            );
        }
    }
    #[test]
    #[ignore = "Read public plugin markets from GitHub"]
    fn live_external_markets() {
        for tag in ["claude-code-plugin", "opencode-plugin", "agent-skills"] {
            let page = blocking(discover(tag, 1)).unwrap();
            assert_eq!(page.tag, tag);
            assert!(!page.repos.is_empty(), "{tag}");
        }
    }
    #[test]
    fn topic_discovery_filters_redirects_duplicates_and_non_topic_repos() {
        let candidate = |repo: &str| json!({"full_name":repo,"topics":["mygent"],"private":false});
        let response = json!({"items":[candidate("org/first"),candidate("Org/First"),candidate("x/.."),candidate("x/path?query"),candidate("x/first/name"),{"full_name":"other/repo","private":false,"topics":["wrong"]},{"full_name":"private/org","private":true,"topics":["mygent"]}],"total_count":21});
        let first = topics("mygent", 1, &response).unwrap();
        assert_eq!(first.repos, ["org/first"]);
        assert!(first.more);
        assert!(!topics("mygent", 2, &response).unwrap().more);
        assert!(topics("mygent", 1, &json!({"message":"rate limited"})).is_err());
        assert!(blocking(discover("mygent", 51)).is_err());
    }
    #[test]
    fn skill_tree_excludes_symlinks_scripts_traversal_and_oversized_blobs() {
        let item = |path: &str, mode: &str, size: u64| json!({"type":"blob","mode":mode,"path":path,"size":size});
        let tree = json!({"truncated":false,"tree":[item("SKILL.md","100644",1),item("plugins/deep/skills/review/SKILL.md","100644",65536),item("skills/run/SKILL.md","120000",1),item("tools/index.js","100644",100),item("../SKILL.md","100644",1),item("big/SKILL.md","100644",65537)]});
        assert_eq!(
            paths(&tree).unwrap().0,
            ["SKILL.md", "plugins/deep/skills/review/SKILL.md"]
        );
        assert!(paths(&json!({"truncated":true,"tree":tree["tree"]})).is_err());
        assert_eq!(paths(&tree).unwrap().1, ["tools/index.js"]);
        let only = json!({"truncated":false,"tree":[
            item("lib/calc.py","100755",131072),item("lib/link.js","120000",4),
            item("lib/big.ts","100644",131073),item("../escape.py","100644",4),
            item("node_modules/pkg/index.js","100644",4),item("index.d.ts","100644",4)
        ]});
        let (docs, scripts) = paths(&only).unwrap();
        assert!(docs.is_empty());
        assert_eq!(scripts, ["lib/calc.py"]);
        assert!(blocking(preview("example/skill", "HEAD", "SKILL.md")).is_err());
    }
    #[test]
    #[ignore = "Reads public GitHub topic results."]
    fn live_topic_search() {
        let topic = blocking(discover("mygent", 1)).unwrap();
        println!(
            "{} public repositories on the first page",
            topic.repos.len()
        );
    }
    #[test]
    #[ignore = "Reads public GitHub skill sources. No account required."]
    fn public_skill_sources() {
        for (i, name) in ["systematic-debugging", "skill-creator"].iter().enumerate() {
            let list = blocking(browse(SOURCES[i].into())).unwrap();
            let path = format!("skills/{name}/SKILL.md");
            assert!(list.paths.contains(&path));
            let text = blocking(preview(&list.repo, &list.revision, &path)).unwrap();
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
