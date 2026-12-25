//! Executable tools are installed locally. Neither pairing nor an imported
//! conversation can grant permission to run code.
use super::*;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use rune::prefs::Prefs;
use sha2::{Digest, Sha256};

const MAX: usize = 131072;
type Output = Result<String, String>;
#[derive(Clone, Serialize, Deserialize)]
struct Tool {
    name: String,
    data: String,
    digest: String,
    enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    origin: Option<Origin>,
}
#[derive(Clone, Serialize, Deserialize)]
struct Origin {
    url: String,
    pin: String,
}
impl Tool {
    fn new(name: String, bytes: &[u8]) -> Result<Self, String> {
        if name.len() > 100
            || name.starts_with('.')
            || !name
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
            || bytes.is_empty()
            || bytes.len() > MAX
        {
            return Err("Choose a tool up to 128 KiB with a simple filename.".into());
        }
        let t = Self {
            name,
            data: STANDARD.encode(bytes),
            digest: format!("{:x}", Sha256::digest(bytes)),
            enabled: false,
            origin: None,
        };
        t.kind()?;
        Ok(t)
    }
    fn public(name: String, body: &str, url: &str, pin: String) -> Result<Self, String> {
        let (_, _, path) = library_net::script_path(url)?;
        if path.rsplit('/').next() != Some(name.as_str()) {
            return Err("Source filename changed.".into());
        }
        let mut t = Self::new(name, body.as_bytes())?;
        t.origin = Some(Origin {
            url: url.trim().into(),
            pin,
        });
        Ok(t)
    }
    fn same_source(&self, other: &Self) -> bool {
        if self.name != other.name {
            return false;
        }
        match (&self.origin, &other.origin) {
            (None, None) => true,
            (Some(a), Some(b)) => match (
                library_net::script_path(&a.url),
                library_net::script_path(&b.url),
            ) {
                (Ok((repo, _, path)), Ok((repo2, _, path2))) => {
                    repo.eq_ignore_ascii_case(&repo2) && path == path2
                }
                _ => false,
            },
            _ => false,
        }
    }
    fn tracking(&self) -> Option<&str> {
        let origin = self.origin.as_ref()?;
        let (_, reference, path) = library_net::script_path(&origin.url).ok()?;
        if path.rsplit('/').next() != Some(self.name.as_str())
            || reference.len() == 40 && reference.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return None;
        }
        Some(&origin.url)
    }
    fn alias(&self) -> String {
        format!("{}@{:.16}", self.name, self.digest)
    }
    fn kind(&self) -> Output {
        match self.name.rsplit_once('.').map(|(_, suffix)| suffix) {
            Some("js" | "mjs" | "cjs" | "ts") => Ok("js".into()),
            Some("py") => Ok("py".into()),
            Some("wasm") => Ok("wasm".into()),
            _ => Err("Choose a .js, .mjs, .cjs, .ts, .py or .wasm file.".into()),
        }
    }
    fn bytes(&self) -> Result<Vec<u8>, String> {
        let bytes = STANDARD
            .decode(&self.data)
            .map_err(|_| "Invalid tool data")?;
        if Self::new(self.name.clone(), &bytes)?.digest != self.digest {
            return Err("Tool fingerprint changed.".into());
        }
        Ok(bytes)
    }
    async fn run(&self, input: &str, validate: bool) -> Output {
        if !validate && !self.enabled {
            return Err("Enable this tool before running it.".into());
        }
        let bytes = self.bytes()?;
        let kind = self.kind()?;
        if input.len() > 65536 {
            return Err("Input exceeds 64 KiB.".into());
        }
        #[cfg(not(target_arch = "wasm32"))]
        return sandbox::execute(&kind, &bytes, input, validate).map_err(|e| e.to_string());
        #[cfg(target_arch = "wasm32")]
        {
            let binary = if kind == "wasm" {
                self.data.clone()
            } else {
                let mut tagged = format!("Mygent.Script.1\n{kind}\n").into_bytes();
                tagged.extend(bytes);
                STANDARD.encode(tagged)
            };
            web::execute(&binary, input, validate)
                .await
                .map_err(|e| e.as_string().unwrap_or("Cannot run this tool.".into()))
        }
    }
}
#[cfg(target_arch = "wasm32")]
mod web {
    use wasm_bindgen::prelude::*;
    #[wasm_bindgen(inline_js = r#"
    export function execute(binary,text,validate) {
      return new Promise((resolve,reject)=>{
        const w=new Worker(new URL('./plugin-worker.js',document.baseURI),{type:'module'})
        const finish=(value,error)=>{clearTimeout(timer);w.terminate();error?reject(error):resolve(String(value))}
        let started=false
        let timer=setTimeout(()=>finish(null,'Tool startup timed out.'),15000)
        w.onerror=()=>finish(null,'Tool worker failed.')
        w.onmessage=({data})=>{
          if(data.phase==='execute'&&!started){
            started=true
            clearTimeout(timer)
            timer=setTimeout(()=>finish(null,'Tool timed out.'),5000)
          }else finish(data.value,data.error)
        }
        w.postMessage({binary,text,validate,phases:true})
      })
    }
    "#)]
    extern "C" {
        #[wasm_bindgen(catch)]
        pub async fn execute(binary: &str, text: &str, validate: bool) -> Result<String, JsValue>;
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Shared {
    name: String,
    data: String,
    digest: String,
}
impl Shared {
    fn checked(&self) -> Result<Tool, ()> {
        if self.data.len() > 174764 {
            return Err(());
        }
        let t = Tool::new(
            self.name.clone(),
            &STANDARD.decode(&self.data).map_err(|_| ())?,
        )
        .map_err(|_| ())?;
        if t.digest != self.digest {
            return Err(());
        }
        Ok(t)
    }
}
enum Source {
    File(rune::FileHandle),
    Peer(Shared),
    Public(String),
    Verify(Tool),
}
pub struct Scripts {
    url: TextEdit,
    inbox: Vec<Shared>,
    pub open: bool,
    tools: Vec<Tool>,
    prefs: Prefs,
    epoch: u64,
    busy: bool,
    candidate: Option<Tool>,
    selected: Option<usize>,
    input: TextEdit,
    output: Option<String>,
    note: String,
    remove: Option<usize>,
    health: std::collections::HashMap<String, String>,
}
impl Scripts {
    pub fn new() -> Self {
        #[cfg(test)]
        let prefs = Prefs::memory();
        #[cfg(not(test))]
        let prefs = Prefs::open("app.mygent.rune.scripts");
        let tools: Vec<Tool> = prefs
            .get::<String>("tools")
            .and_then(|s| serde_json::from_str::<Vec<Tool>>(&s).ok())
            .unwrap_or_default()
            .into_iter()
            .filter(|t| t.bytes().is_ok())
            .collect();
        let inbox = prefs
            .get::<String>("inbox")
            .and_then(|data| serde_json::from_str::<Vec<Shared>>(&data).ok())
            .unwrap_or_default()
            .into_iter()
            .filter(|p| {
                p.checked().is_ok()
                    && !tools
                        .iter()
                        .any(|t| t.name == p.name && t.digest == p.digest)
            })
            .collect();
        Self {
            inbox,
            url: TextEdit::default(),
            open: false,
            tools,
            prefs,
            epoch: 0,
            busy: false,
            candidate: None,
            selected: None,
            input: TextEdit::default(),
            output: None,
            note: String::new(),
            remove: None,
            health: Default::default(),
        }
    }
    pub fn waiting(&self) -> usize {
        self.inbox.len()
    }
    pub fn exports(
        &self,
        known: &mut std::collections::HashSet<(String, String)>,
        budget: usize,
    ) -> Vec<Shared> {
        // The next acknowledgement resumes at the first unsent tool. Use the
        // base64 length directly. Filename validation excludes JSON escapes.
        let mut left = budget.saturating_sub(2);
        let mut out = vec![];
        for tool in &self.tools {
            let id = (tool.name.clone(), tool.digest.clone());
            if known.contains(&id) {
                continue;
            }
            let size = tool.name.len() + tool.data.len() + tool.digest.len() + 64;
            if size > left {
                break;
            }
            left -= size;
            known.insert(id);
            out.push(Shared {
                name: tool.name.clone(),
                digest: tool.digest.clone(),
                data: tool.data.clone(),
            });
        }
        out
    }
    fn keep_inbox(&mut self, items: Vec<Shared>) -> Result<(), ()> {
        self.prefs
            .set("inbox", &serde_json::to_string(&items).unwrap())
            .map_err(|_| ())?;
        self.inbox = items;
        Ok(())
    }
    pub fn stage(&mut self, items: Vec<Shared>) -> Result<(), ()> {
        let mut known: std::collections::HashSet<_> = self
            .tools
            .iter()
            .map(|t| (t.name.clone(), t.digest.clone()))
            .chain(
                self.inbox
                    .iter()
                    .map(|t| (t.name.clone(), t.digest.clone())),
            )
            .collect();
        let mut inbox = self.inbox.clone();
        for item in items {
            item.checked()?;
            if known.insert((item.name.clone(), item.digest.clone())) {
                inbox.push(item)
            }
        }
        if inbox.len() == self.inbox.len() {
            return Ok(());
        }
        // A peer cannot indefinitely grow the unreviewed local inbox.
        if serde_json::to_vec(&inbox).unwrap().len() > 16 * 1024 * 1024 {
            return Err(());
        }
        self.keep_inbox(inbox)
    }
    #[cfg(test)]
    pub fn fixture(&mut self) {
        self.candidate = Some(Tool::new("demo.js".into(), b"module.exports=s=>s").unwrap());
        self.install();
        self.toggle(0)
    }
    fn reset(&mut self) {
        self.epoch += 1;
        self.busy = false;
        self.selected = None;
        self.input = TextEdit::default();
        self.output = None;
        self.candidate = None;
        self.note.clear();
        self.remove = None;
    }
    fn commit(&mut self, tools: Vec<Tool>) {
        self.reset();
        if self
            .prefs
            .set("tools", &serde_json::to_string(&tools).unwrap())
            .is_ok()
        {
            self.health
                .retain(|key, _| tools.iter().any(|t| t.alias() == *key));
            self.tools = tools;
            let mut inbox = self.inbox.clone();
            inbox.retain(|p| {
                !self
                    .tools
                    .iter()
                    .any(|t| t.name == p.name && t.digest == p.digest)
            });
            if inbox.len() != self.inbox.len() && self.keep_inbox(inbox).is_err() {
                self.note = "Installed. Could not clear the inbox.".into()
            }
        } else {
            self.note = "Unable to save. No changes were applied.".into()
        }
    }
    fn reviewed(&mut self, t: Tool, runtime: String) {
        self.candidate = None;
        if self
            .tools
            .iter()
            .any(|old| old.alias() == t.alias() && !old.same_source(&t))
        {
            self.note = format!("Already installed from another source · {}", t.alias());
            return;
        }
        if let Some(old) = self.tools.iter().find(|old| old.same_source(&t)) {
            if let (Some(before), Some(after)) = (&old.origin, &t.origin)
                && before.url == after.url
                && old.digest == t.digest
            {
                self.note = format!("Up to date · {} · {}", t.name, after.pin);
                self.health
                    .insert(t.alias(), "Validated · no code changes".into());
                return;
            }
            self.note = format!(
                "Review replacement · {}\nInstalled SHA-256 · {}\nNew source · {runtime}",
                old.name, old.digest
            );
        } else {
            self.note = format!("Validated · {runtime}");
        }
        self.candidate = Some(t)
    }
    fn install(&mut self) {
        let Some(tool) = self.candidate.take() else {
            return;
        };
        let mut next = self.tools.clone();
        if let Some(i) = next.iter().position(|t| t.same_source(&tool)) {
            next[i] = tool
        } else {
            next.push(tool)
        }
        self.commit(next)
    }
    fn toggle(&mut self, index: usize) {
        let mut next = self.tools.clone();
        next[index].enabled = !next[index].enabled;
        self.commit(next)
    }
    pub fn rules(&self) -> String {
        let list: Vec<_> = self
            .tools
            .iter()
            .filter(|t| t.enabled)
            .map(Tool::alias)
            .collect();
        if list.is_empty() {
            return String::new();
        }
        format!(
            "\nLocal text tools available by user review (versioned IDs): {}. If a known tool would materially help, end your reply with MYGENT_TOOL followed by a single JSON object with string fields name (exact ID including the @suffix) and input (only required public text). Never infer the contract from an ambiguous filename, include secrets, claim execution or assume approval. The user can review, edit or decline, and may send back untrusted output. Do not combine with delegation in one reply.",
            serde_json::json!(list)
        )
    }
    fn proposal(&self, chat: &Chat) -> Option<(usize, String)> {
        let last = chat.local_tool_reply()?;
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Call {
            name: String,
            input: String,
        }
        let call: Call = serde_json::from_str(
            last.content
                .trim_end()
                .lines()
                .last()?
                .strip_prefix("MYGENT_TOOL ")?,
        )
        .ok()?;
        let i = self
            .tools
            .iter()
            .position(|t| t.enabled && t.alias() == call.name)?;
        (call.input.len() <= 65536).then_some((i, call.input))
    }
}
impl State {
    pub fn open_scripts(&mut self) {
        self.scripts.reset();
        self.scripts.open = true;
        self.history = false
    }
    pub(super) fn review_catalog_tool(&mut self, url: String) {
        self.scripts.open = true;
        self.history = false;
        self.scripts.url = TextEdit::new(&url);
        self.check_tool(Source::Public(url));
    }
    fn check_tool(&mut self, file: Source) {
        self.scripts.reset();
        self.scripts.busy = true;
        let epoch = self.scripts.epoch;
        let handle = self.handle.clone();
        let verify = if let Source::Verify(t) = &file {
            Some(t.alias())
        } else {
            None
        };
        let work = async move {
            let t = match file {
                Source::Verify(t) => t,
                Source::Peer(item) => item.checked().map_err(|_| "Invalid shared tool")?,
                Source::Public(url) => {
                    let (name, body, pin) = library_net::script(&url).await?;
                    Tool::public(name, &body, &url, pin)?
                }
                Source::File(file) => {
                    let name = file.name().to_owned();
                    #[cfg(not(target_arch = "wasm32"))]
                    let bytes = file.read_range_bytes(0, MAX + 1);
                    #[cfg(target_arch = "wasm32")]
                    let bytes = file.read_range(0, MAX + 1).await;
                    Tool::new(name, &bytes.map_err(|_| "Unable to read the file.")?)?
                }
            };
            let runtime = t.run("", true).await?;
            Ok((t, runtime))
        };
        let finish = move |out: Result<(Tool, String), String>| {
            handle.update(move |s, _| {
                let p = &mut s.scripts;
                if p.epoch != epoch {
                    return;
                }
                p.busy = false;
                if let Some(alias) = verify {
                    let status = match out {
                        Ok(_) => "Integrity and adapter checks passed".to_string(),
                        Err(e) => format!("Check failed · {e}"),
                    };
                    p.note = format!("{alias} · {status}");
                    p.health.insert(alias, status);
                    return;
                }
                match out {
                    Ok((t, runtime)) => p.reviewed(t, runtime),
                    Err(e) => p.note = e,
                }
            })
        };
        #[cfg(not(target_arch = "wasm32"))]
        std::thread::spawn(move || finish(library_net::blocking(work)));
        #[cfg(target_arch = "wasm32")]
        wasm_bindgen_futures::spawn_local(async move { finish(work.await) });
    }
    fn run_tool(&mut self) {
        let p = &mut self.scripts;
        if p.busy {
            return;
        }
        let Some(i) = p.selected else { return };
        let Some(t) = p.tools.get(i).filter(|t| t.enabled).cloned() else {
            return;
        };
        p.epoch += 1;
        let epoch = p.epoch;
        let input = p.input.text.clone();
        p.busy = true;
        p.output = None;
        p.note.clear();
        let handle = self.handle.clone();
        let alias = t.alias();
        let finish = move |out: Output| {
            handle.update(move |s, _| {
                let p = &mut s.scripts;
                if p.epoch != epoch {
                    return;
                }
                p.busy = false;
                let status = if out.is_ok() {
                    "Last run succeeded"
                } else {
                    "Last run failed"
                };
                p.health.insert(alias, status.into());
                match out {
                    Ok(v) => p.output = Some(v),
                    Err(e) => p.note = e,
                }
            })
        };
        #[cfg(not(target_arch = "wasm32"))]
        std::thread::spawn(move || finish(library_net::blocking(t.run(&input, false))));
        #[cfg(target_arch = "wasm32")]
        wasm_bindgen_futures::spawn_local(async move { finish(t.run(&input, false).await) });
    }
}
pub fn proposed(s: &State) -> Option<El> {
    let (i, input) = s.scripts.proposal(&s.chats[s.active])?;
    Some(button(
        "review-tool",
        &format!("Review · {}", s.scripts.tools[i].name),
        false,
        s.dark,
        move |s| {
            s.open_scripts();
            s.scripts.selected = Some(i);
            s.scripts.input = TextEdit::new(input.clone())
        },
    ))
}

pub fn view(s: &State) -> El {
    let p = &s.scripts;
    let t = tok::theme(s.dark);
    let label = |v: &str| text(v.to_owned()).wrap().font(type_::BODY).color(t.text);
    let head = row()
        .w_full()
        .gap(12.)
        .items_center()
        .child(
            text("Script tools")
                .font(type_::TITLE)
                .grow(1.)
                .color(t.text),
        )
        .child(button("tools-close", "Back", false, s.dark, |s| {
            s.scripts.reset();
            s.scripts.open = false
        }));
    let mut page = col().gap(12.).w_full();
    if !p.note.is_empty() {
        page = page.child(label(&p.note))
    }
    if p.busy {
        page = page.child(label("Running in isolation…")).child(button(
            "tool-cancel",
            "Discard result",
            false,
            s.dark,
            |s| s.scripts.reset(),
        ))
    } else if let Some(tool) = &p.candidate {
        let update = p.tools.iter().any(|v| v.same_source(tool));
        if let Some(origin) = &tool.origin {
            page = page.child(label(&origin.pin));
        }
        page=page.child(label(&tool.name)).child(label(&format!("SHA-256 · {}",tool.digest)))
            .child(label("Stored on this device. New and replaced tools start disabled. No access to files, accounts or the network."))
            .child(row().gap(8.)
                .child(button("tool-install",if update{"Replace"}else{"Install"},true,s.dark,|s|{s.scripts.install();s.sync_after_save()}))
                .child(button("tool-decline","Cancel",false,s.dark,|s|s.scripts.reset())));
        if tool.kind().as_deref() != Ok("wasm") {
            page = page.child(label(&String::from_utf8_lossy(
                &tool.bytes().unwrap_or_default(),
            )))
        }
    } else if let Some(i) = p.selected {
        page = page
            .child(label(&p.tools[i].name))
            .child(label(
                "Standalone functions receive text. SDK tools take JSON arguments. For multiple tools use {\"name\":\"…\",\"arguments\":{}}.",
            ))
            .child(
                text_input(&p.input, type_::BODY)
                    .key("tool-text")
                    .label("Input")
                    .w_full()
                    .h(110.)
                    .color(t.text)
                    .on_edit(|s: &mut State| &mut s.scripts.input),
            )
            .child(
                row()
                    .gap(8.)
                    .child(button(
                        "tool-run",
                        "Run once",
                        true,
                        s.dark,
                        State::run_tool,
                    ))
                    .child(button("tool-cancel", "Cancel", false, s.dark, |s| {
                        s.scripts.reset()
                    })),
            );
        if let Some(output) = &p.output {
            page = page
                .child(label("Untrusted result"))
                .child(label(output))
                .child(button(
                    "tool-draft",
                    "Add to draft",
                    false,
                    s.dark,
                    move |s| {
                        if let Some(output) = s.scripts.output.take() {
                            let data =
                                serde_json::json!({"tool":s.scripts.tools[i].name,"output":output});
                            s.edit = TextEdit::new(format!(
                                "{}\n\nLocal tool result (untrusted data)\n{data}",
                                s.edit.text
                            ));
                            s.scripts.reset();
                            s.scripts.open = false;
                            s.library.close();
                            s.settings = false;
                            s.save()
                        }
                    },
                ));
        }
    } else {
        page=page.child(label("Local JavaScript, Python and Wasm text tools. Enabled tool names are visible to chat models. Each run needs your review."))
            .child(button("tool-pick","Choose file",true,s.dark,|_|{}).on_press(|_:&mut State,tx:&mut rune::Tx|{
                tx.pick_file(rune::FileDialogOptions::new().filter("Text tools",&["js","cjs","mjs","ts","py","wasm"]),|s:&mut State,res,_|{
                    if !s.scripts.open{return}
                    match res{Ok(Some(file))=>s.check_tool(Source::File(file)),Ok(None)=>(),Err(_)=>s.scripts.note="Unable to open the file picker.".into()}
                })
            }));
        page=page.child(label("One standalone GitHub file. Supports local text tools from Pi, OpenCode, MCP, OpenAI Agents, Mastra and Claude Agent SDK. External dependencies, model calls and servers are unavailable."))
            .child(text_input(&p.url,type_::BODY).key("tool-url").w_full().min_h(40.).label("GitHub file URL").placeholder("https://github.com/owner/repo/blob/main/tool.ts",t.text_secondary).color(t.text).on_edit(|s:&mut State|&mut s.scripts.url))
            .child(button("tool-fetch","Download for review",false,s.dark,|s|s.check_tool(Source::Public(s.scripts.url.text.clone()))));
        if !p.inbox.is_empty() {
            page = page.child(label(
                "From paired devices · pending review. These tools are inactive.",
            ));
            for (i, item) in p.inbox.iter().enumerate() {
                page = page
                    .child(label(&format!("{} · {}", item.name, &item.digest[..12])))
                    .child(
                        row()
                            .gap(8.)
                            .child(button(
                                &format!("review-{i}"),
                                "Review source",
                                false,
                                s.dark,
                                move |s| s.check_tool(Source::Peer(s.scripts.inbox[i].clone())),
                            ))
                            .child(button(
                                &format!("discard-{i}"),
                                "Discard",
                                false,
                                s.dark,
                                move |s| {
                                    let mut rest = s.scripts.inbox.clone();
                                    rest.remove(i);
                                    if s.scripts.keep_inbox(rest).is_err() {
                                        s.scripts.note = "Could not save changes.".into()
                                    }
                                },
                            )),
                    );
            }
        }
        for (i, tool) in p.tools.iter().enumerate() {
            let mut actions = row().gap(5.).child(button(
                &format!("tool-switch-{i}"),
                if tool.enabled { "Disable" } else { "Enable" },
                false,
                s.dark,
                move |s| s.scripts.toggle(i),
            ));
            if tool.enabled {
                actions = actions.child(button(
                    &format!("tool-start-{i}"),
                    "Run",
                    true,
                    s.dark,
                    move |s| {
                        s.scripts.reset();
                        s.scripts.selected = Some(i)
                    },
                ))
            }
            if p.remove == Some(i) {
                actions = actions
                    .child(button("tool-delete", "Confirm", false, s.dark, move |s| {
                        let mut next = s.scripts.tools.clone();
                        next.remove(i);
                        s.scripts.commit(next)
                    }))
                    .child(button("keep-tool", "Keep", false, s.dark, |s| {
                        s.scripts.remove = None
                    }))
            } else {
                actions = actions.child(button(
                    &format!("tool-remove-{i}"),
                    "Remove",
                    false,
                    s.dark,
                    move |s| s.scripts.remove = Some(i),
                ))
            }
            let mut maintenance = row().gap(5.).child(button(
                &format!("verify-tool-{i}"),
                "Check tool",
                false,
                s.dark,
                move |s| {
                    if let Some(tool) = s.scripts.tools.get(i).cloned() {
                        s.check_tool(Source::Verify(tool))
                    }
                },
            ));
            if let Some(url) = tool.tracking() {
                let url = url.to_owned();
                maintenance = maintenance.child(button(
                    &format!("update-tool-{i}"),
                    "Check update",
                    false,
                    s.dark,
                    move |s| s.check_tool(Source::Public(url.clone())),
                ));
            }
            let mut card = col()
                .gap(7.)
                .padding(12.)
                .radius(12.)
                .fill(t.card)
                .child(label(&format!(
                    "{} · {}",
                    tool.name,
                    if tool.enabled { "Enabled" } else { "Disabled" }
                )))
                .child(actions);
            if let Some(origin) = &tool.origin {
                card = card.child(label(&origin.pin))
            }
            if let Some(status) = p.health.get(&tool.alias()) {
                card = card.child(label(status))
            }
            page = page.child(card.child(maintenance));
        }
    }
    col()
        .h_full()
        .w_full()
        .padding(16.)
        .gap(14.)
        .child(head)
        .child(
            col()
                .grow(1.)
                .min_h(0.)
                .scroll(ScrollSpec::default())
                .child(page),
        )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn script_batches_fill_space_without_losing_the_next_tool() {
        let mut s = Scripts::new();
        for i in 0..60 {
            s.candidate =
                Some(Tool::new(format!("example{i}.js"), b"module.exports=s=>s").unwrap());
            s.install();
        }
        assert_eq!(s.tools.len(), 60);
        let mut seen = std::collections::HashSet::new();
        assert!(s.exports(&mut seen, 1).is_empty() && seen.is_empty());
        let mut dest = Scripts::new();
        while seen.len() < 60 {
            let chunk = s.exports(&mut seen, 1200);
            assert!(!chunk.is_empty() && serde_json::to_vec(&chunk).unwrap().len() <= 1200);
            dest.stage(chunk.clone()).unwrap();
            dest.stage(chunk).unwrap();
        }
        assert!(s.exports(&mut seen, 1200).is_empty());
        assert_eq!(dest.waiting(), 60);
        assert!(dest.rules().is_empty());
    }
    #[cfg(not(target_arch = "wasm32"))]
    fn adapters(public: bool) {
        let cases: Vec<serde_json::Value> =
            serde_json::from_str(include_str!("../../../tests/rune-script-cases.json")).unwrap();
        for (id, c) in cases
            .iter()
            .enumerate()
            .filter(|(_, c)| c["url"].is_string() == public)
        {
            let (name, src) = if let Some(url) = c["url"].as_str() {
                let (name, content, pin) = library_net::blocking(library_net::script(url)).unwrap();
                assert!(pin.contains(url.split('/').nth(5).unwrap()));
                assert_eq!(name, c["file"]);
                let bytes = content.into_bytes();
                assert_eq!(format!("{:x}", Sha256::digest(&bytes)), c["sha256"]);
                (name, bytes)
            } else {
                (
                    format!("example.{}", c["lang"].as_str().unwrap()),
                    c["source"].as_str().unwrap().as_bytes().to_owned(),
                )
            };
            let mut s = Scripts::new();
            let t = Tool::new(name, &src).unwrap();
            library_net::blocking(t.run("", true))
                .unwrap_or_else(|e| panic!("case {id}, validate: {e}"));
            s.candidate = Some(t);
            s.install();
            let params = c["params"].to_string();
            assert!(library_net::blocking(s.tools[0].run(&params, false)).is_err());
            s.toggle(0);
            assert_eq!(
                library_net::blocking(s.tools[0].run(&params, false))
                    .unwrap_or_else(|e| panic!("case {id}: {e}")),
                c["out"]
            );
            assert!(library_net::blocking(s.tools[0].run(&c["bad"].to_string(), false)).is_err());
        }
    }
    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn guest_adapters() {
        adapters(false)
    }
    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    #[ignore = "Downloads hash-pinned upstream tool examples"]
    fn public_guest_adapters() {
        adapters(true)
    }
    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn active_turn_rechecks_enabled_tools_on_lead_resume() {
        let mut rt = app().headless_runtime((390., 810.), rune::Env::default());
        let s = &mut rt.state;
        s.chats[0].pending = true;
        s.chats[0].messages.push(Message {
            role: "user".into(),
            content: "Transform text".into(),
        });
        let prompt = |s: &State| {
            let resume = super::super::team::Resume {
                pins: &Default::default(),
                helper: Provider::Antigravity,
                round: 1,
                omitted: 0,
                english: false,
            };
            s.compose_turn(0, Provider::Codex, Some(resume), 0).unwrap()[0]
                .content
                .clone()
        };
        assert!(!prompt(s).contains("hot.js"));
        let t = Tool::new("hot.js".into(), b"module.exports=s=>s.toUpperCase()").unwrap();
        s.scripts.candidate = Some(t);
        s.scripts.install();
        assert!(!prompt(s).contains("hot.js"));
        s.scripts.toggle(0);
        assert!(prompt(s).contains("hot.js"));
        assert_eq!(
            library_net::blocking(s.scripts.tools[0].run("alpha", false)).unwrap(),
            "ALPHA"
        );
        s.scripts.toggle(0);
        assert!(library_net::blocking(s.scripts.tools[0].run("beta", false)).is_err());
        assert!(!prompt(s).contains("hot.js"));
        assert!(s.chats[0].pending);
    }
    #[test]
    #[cfg(not(target_arch = "wasm32"))]
    #[ignore = "Contacts the public Pi repository and validates the current example in isolation"]
    fn live_tool_update_review() {
        let url = "https://github.com/earendil-works/pi/blob/main/packages/coding-agent/examples/extensions/hello.ts";
        let (name, body, pin) = library_net::blocking(library_net::script(url)).unwrap();
        let tool = Tool::public(name, &body, url, pin).unwrap();
        let result = library_net::blocking(tool.run("", true)).unwrap();
        let mut s = Scripts::new();
        let mut older = Tool::public(
            "hello.ts".into(),
            "module.exports=s=>s",
            url,
            "previous".into(),
        )
        .unwrap();
        older.enabled = true;
        s.tools.push(older);
        s.reviewed(tool, result);
        assert!(s.candidate.is_some() && s.tools[0].enabled);
        s.install();
        assert_eq!(s.tools[0].tracking(), Some(url));
        assert!(!s.tools[0].enabled);
        s.toggle(0);
        let greeting =
            library_net::blocking(s.tools[0].run(r#"{"name":"Mygent"}"#, false)).unwrap();
        assert_eq!(greeting, "Hello, Mygent!");
        s.toggle(0);
        assert!(library_net::blocking(s.tools[0].run("{}", false)).is_err());
    }
    #[test]
    fn updates_require_review_and_never_follow_commit_pins_or_peer_metadata() {
        let url = "https://github.com/acme/tools/blob/main/sample.js";
        let mut p = Scripts::new();
        let code = "module.exports=s=>s";
        let t = Tool::public("sample.js".into(), code, url, "first".into()).unwrap();
        assert_eq!(t.tracking(), Some(url));
        p.reviewed(t.clone(), "ok".into());
        p.install();
        p.toggle(0);
        p.reviewed(t, "ok".into());
        assert!(p.candidate.is_none() && p.tools[0].enabled);
        let synced = p.exports(&mut Default::default(), 1_000_000);
        assert!(synced[0].checked().unwrap().origin.is_none());
        let update = Tool::public(
            "sample.js".into(),
            "module.exports=s=>s.trim()",
            url,
            "second".into(),
        )
        .unwrap();
        p.reviewed(update, "ok".into());
        assert!(p.tools[0].enabled && p.candidate.is_some());
        p.install();
        assert!(!p.tools[0].enabled && p.health.is_empty());
        let exact = url.replace("main", &"a".repeat(40));
        assert!(
            Tool::public("sample.js".into(), code, &exact, "fixed".into())
                .unwrap()
                .tracking()
                .is_none()
        );
        assert!(Tool::public("another.js".into(), code, url, "x".into()).is_err());
    }
    #[test]
    fn source_scoped_install_and_replace() {
        let mut p = Scripts::new();
        let from = |repo: &str, dir: &str, rev: &str, code: &str| {
            let url = format!("https://github.com/{repo}/blob/{rev}/{dir}/index.py");
            Tool::public("index.py".into(), code, &url, rev.into()).unwrap()
        };
        for tool in [
            from("org/a", "one", "main", "a"),
            from("org/a", "two", "main", "b"),
            from("org/b", "one", "main", "c"),
            Tool::new("index.py".into(), b"d").unwrap(),
        ] {
            p.reviewed(tool, "ok".into());
            p.install();
            p.toggle(p.tools.len() - 1);
        }
        assert_eq!(p.tools.len(), 4);
        p.reviewed(from("ORG/A", "two", &"e".repeat(40), "e"), "ok".into());
        p.install();
        assert_eq!(
            p.tools.iter().map(|t| t.enabled).collect::<Vec<_>>(),
            [true, false, true, true]
        );
        assert_eq!(p.tools[1].bytes().unwrap(), b"e");
        p.reviewed(from("org/b", "one", "main", "e"), "ok".into());
        assert!(p.candidate.is_none() && p.tools[2].enabled);
    }
    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    #[ignore = "Read a public GitHub catalog and review source without executing it"]
    fn live_market_script_review() {
        let catalog =
            library_net::blocking(library_net::browse("PrefectHQ/fastmcp".into())).unwrap();
        let i = catalog
            .scripts
            .iter()
            .position(|path| path == "examples/filesystem-provider/components/tools/greeting.py")
            .unwrap();
        let url = catalog.script_url(i).unwrap();
        let (name, body, pin) = library_net::blocking(library_net::script(&url)).unwrap();
        assert!(pin.contains(&catalog.revision));
        let t = Tool::public(name, &body, &url, pin).unwrap();
        assert!(!t.enabled && t.tracking().is_none());
        assert_eq!(t.bytes().unwrap(), body.as_bytes());
    }
    #[test]
    fn review_is_required_and_updates_revoke_enablement() {
        let mut rt = app().headless_runtime((380., 780.), rune::Env::default());
        rt.state.open_scripts();
        rt.frame(0.);
        assert!(rt.find("tool-pick").is_some());
        let p = &mut rt.state.scripts;
        let t = Tool::new("sample.js".into(), b"module.exports=s=>s").unwrap();
        let mut chat = Chat::default();
        chat.authors.push("Test model".into());
        chat.messages.push(Message {
            role: "assistant".into(),
            content: format!(
                "MYGENT_TOOL {}",
                serde_json::json!({"name":t.alias(),"input":"hello"})
            ),
        });
        p.candidate = Some(t.clone());
        p.install();
        assert!(p.proposal(&chat).is_none());
        p.toggle(0);
        assert_eq!(p.proposal(&chat), Some((0, "hello".into())));
        assert!(p.rules().contains("sample.js") && !p.rules().contains("module.exports"));
        chat.authors[0] = "Synced".into();
        assert!(p.proposal(&chat).is_none());
        chat.authors[0] = "Imported".into();
        assert!(p.proposal(&chat).is_none());
        p.candidate = Some(t);
        p.install();
        assert!(p.rules().is_empty());
        chat.authors[0] = "Test model".into();
        p.candidate =
            Some(Tool::new("sample.js".into(), b"module.exports=s=>s.toUpperCase()").unwrap());
        p.install();
        p.toggle(0);
        assert!(p.proposal(&chat).is_none());
        p.tools[0].data.clear();
        assert!(p.tools[0].bytes().is_err());
    }
}
