//! Import completed conversations as inert text. Never deserialize a Chat
//! from the legacy workspace or write to the source database.
use super::*;
use crate::library::mcp::Endpoint;
use std::collections::HashSet;
const LIMIT: usize = 32 * 1024 * 1024;
const PAGE: usize = 8;
#[derive(Default)]
pub(super) struct Panel {
    busy: bool,
    password: rune::SecretInput,
    status: String,
    rows: Vec<(bool, Record)>,
    page: usize,
    skills: Vec<library::Skill>,
    index: usize,
    servers: Vec<Endpoint>,
}
#[cfg(target_arch = "wasm32")]
mod web {
    use wasm_bindgen::prelude::*;
    #[wasm_bindgen(inline_js = r#"
export async function workspacePresent(){
  try{return (await indexedDB.databases()).some(db=>db.name==='mygent.chat')}
  catch{return false}
}
export async function oldChats(max){
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open("mygent.chat")
    req.onupgradeneeded=()=>req.transaction.abort()
    req.onerror=()=>reject(Error('Missing database'))
    req.onsuccess=()=>resolve(req.result)
  })
  try{
    const projects=new Map(),rows=[],bytes=new TextEncoder()
    let size=0
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('entries','readonly')
      tx.onabort=()=>reject(Error('Read failed'))
      tx.oncomplete=resolve
      const cursor=tx.objectStore('entries').openCursor()
      cursor.onsuccess=()=>{
        const c=cursor.result
        if(!c)return
        const v=c.value
        if(v?.kind==='project'&&typeof v.name==='string'&&typeof v.id==='string')projects.set(v.id,v.name)
        else if(Array.isArray(v?.messages)){
          const row={title:typeof v.title==='string'?v.title.slice(0,128):'',updated:Number.isSafeInteger(v.updated)&&v.updated>=0?v.updated:0,
            messages:v.messages.map(m=>({role:typeof m?.role==='string'?m.role:null,content:typeof m?.content==='string'?m.content:null}))}
          size+=bytes.encode(JSON.stringify(row)).length
          if(size>max){tx.abort();return}
          rows.push([v.projectId,row])
        }
        c.continue()
      }
    })
    const chats=rows.map(([id,row])=>({...row,project:projects.get(id)??''}))
    const result=JSON.stringify({version:1,chats})
    if(bytes.encode(result).length>max)throw Error('Too large')
    return result
  }finally{db.close()}
}
"#)]
    extern "C" {
        #[wasm_bindgen(catch,js_name=workspacePresent)]
        pub async fn present() -> Result<JsValue, JsValue>;
        #[wasm_bindgen(catch,js_name=oldChats)]
        pub async fn read(max: u32) -> Result<String, JsValue>;
    }
}

#[derive(Deserialize)]
struct Source {
    kind: Option<String>,
    #[serde(default)]
    projects: Vec<ProjectLabel>,
    #[serde(default)]
    skills: Vec<serde_json::Value>,
    #[serde(default)]
    mcp: Vec<serde_json::Value>,
    version: u8,
    chats: Vec<serde_json::Value>,
}
#[derive(Deserialize)]
struct ProjectLabel {
    name: String,
}
struct Import {
    chats: Vec<Record>,
    servers: Vec<Endpoint>,
    skills: Vec<library::Skill>,
}
fn read(bytes: &[u8]) -> Result<Import, String> {
    if bytes.len() > LIMIT {
        return Err("Choose a history file up to 32 MiB.".into());
    }
    let source: Source =
        serde_json::from_slice(bytes).map_err(|_| "Expected a Mygent history JSON file.")?;
    if source.version != 1 {
        return Err("Unsupported history version.".into());
    }
    let mut items = Vec::new();
    for mut value in source.chats {
        if source.kind.as_deref() == Some("mygent-profile") {
            let Some(chat) = value.as_object_mut() else {
                continue;
            };
            let name = match chat.get("project") {
                Some(serde_json::Value::Null) => "",
                Some(id) => {
                    let Some(label) = id
                        .as_u64()
                        .and_then(|n| usize::try_from(n).ok())
                        .and_then(|n| source.projects.get(n))
                        .filter(|p| p.name.len() <= 320)
                    else {
                        continue;
                    };
                    &label.name
                }
                None => continue,
            };
            chat.insert("project".into(), name.into());
        }
        let Ok(record) = serde_json::from_value::<Record>(value) else {
            continue;
        };
        if valid_record(&record) {
            items.push(record)
        }
    }
    items.sort_by_key(|r| std::cmp::Reverse(r.updated));
    let mut skills = Vec::new();
    if source.kind.as_deref() == Some("mygent-profile") {
        let mut seen = HashSet::new();
        for row in source.skills {
            if let (Some(name), Some(body)) = (row["name"].as_str(), row["body"].as_str())
                && seen.insert((name.to_owned(), body.to_owned()))
                && let Some(skill) = library::Skill::archived(name, body)
            {
                skills.push(skill)
            }
        }
    }
    let mut servers = Vec::new();
    if source.kind.as_deref() == Some("mygent-profile") {
        let mut seen = HashSet::new();
        for url in source.mcp.iter().filter_map(|v| v.as_str()) {
            if let Ok(mut e) = Endpoint::new("MCP", url)
                && e.shareable()
                && seen.insert(e.url.clone())
            {
                if let Some(host) = url::Url::parse(&e.url)
                    .ok()
                    .and_then(|u| u.domain().map(str::to_owned))
                {
                    e.name = host.chars().take(80).collect();
                }
                servers.push(e)
            }
        }
    }
    Ok(Import {
        servers,
        chats: items,
        skills,
    })
}
async fn source(file: Option<rune::FileHandle>, pass: String) -> Result<Import, String> {
    if let Some(file) = file {
        #[cfg(not(target_arch = "wasm32"))]
        let bytes = file.read_range_bytes(0, LIMIT + 1);
        #[cfg(target_arch = "wasm32")]
        let bytes = file.read_range(0, LIMIT + 1).await;
        let bytes = bytes.map_err(|_| "Cannot read history file.")?;
        if pass.is_empty() {
            return read(&bytes).map_err(|_|"Expected history JSON. For an encrypted chat or workspace backup enter its password before choosing the file.".into());
        }
        return read(&cloud::open_history(&pass, &bytes).await?);
    }
    #[cfg(target_arch="wasm32")]
    return read(web::read(LIMIT as u32).await.map_err(|_|"Cannot read the original workspace. Check this site and browser profile or use a JSON export up to 32 MiB.")?.as_bytes());
    #[cfg(not(target_arch = "wasm32"))]
    Err("Choose a history file.".into())
}
fn known(s: &State) -> HashSet<[u8; 32]> {
    s.chats
        .iter()
        .map(|c| sync::digest(&c.project, &c.messages))
        .collect()
}
impl State {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn discover_workspace(handle: AppHandle<State>) {
        wasm_bindgen_futures::spawn_local(async move {
            if web::present().await.ok().and_then(|v| v.as_bool()) == Some(true) {
                handle.update(|s, _| s.previous_workspace = true);
            }
        });
    }
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn review_workspace(&mut self) {
        self.devices.open = true;
        self.history = false;
        self.previous_workspace = false;
        self.browse_history(None);
    }
    fn browse_history(&mut self, file: Option<rune::FileHandle>) {
        if self.devices.running || self.devices.migration.busy {
            return;
        }
        let pass = if file.is_some() {
            self.devices.migration.password.expose_secret(str::to_owned)
        } else {
            String::new()
        };
        self.devices.migration = Panel {
            busy: true,
            ..Default::default()
        };
        let handle = self.handle.clone();
        let epoch = self.devices.epoch;
        let finish = move |result: Result<Import, String>| {
            handle.update(move |s, _| {
                let d = &mut s.devices;
                d.migration.busy = false;
                if d.epoch != epoch || d.running || !d.open {
                    return;
                }
                match result {
                    Ok(rows) => s.stage_history(rows),
                    Err(e) => s.devices.migration.status = e,
                }
            })
        };
        #[cfg(not(target_arch = "wasm32"))]
        std::thread::spawn(move || finish(library_net::blocking(source(file, pass))));
        #[cfg(target_arch = "wasm32")]
        wasm_bindgen_futures::spawn_local(async move { finish(source(file, pass).await) });
    }
    fn stage_history(
        &mut self,
        Import {
            chats: rows,
            servers,
            skills,
        }: Import,
    ) {
        let mut ids = known(self);
        let p = &mut self.devices.migration;
        p.servers = servers
            .into_iter()
            .filter(|e| !self.mcp.registered(&e.url))
            .collect();
        p.skills = skills;
        p.index = 0;
        p.rows = rows
            .into_iter()
            .filter(|r| ids.insert(sync::digest(&r.project, &r.messages)))
            .map(|r| (false, r))
            .collect();
        p.page = 0;
        p.status = format!(
            "{} new complete conversations. Duplicate or incomplete chats are omitted.",
            p.rows.len()
        );
    }
    fn queue_archived_servers(&mut self) {
        let p = &mut self.devices.migration;
        if self.devices.running || !self.devices.open || self.store.failed.get() {
            return;
        }
        let prior = self.mcp.waiting();
        let mut count = 0;
        for server in &p.servers {
            let Ok(batch) = self.mcp.stage(vec![server.clone()]) else {
                break;
            };
            self.mcp.receive(batch);
            count += 1;
        }
        if count == 0 {
            p.status = "Review pending addresses in MCP first.".into();
            return;
        }
        self.save();
        let p = &mut self.devices.migration;
        if self.store.failed.get() {
            self.mcp.undo_receive(prior);
            p.status = "Could not save MCP addresses.".into();
            return;
        }
        p.servers.drain(..count);
        p.status = format!(
            "{} new addresses awaiting review in MCP. No connection made.",
            self.mcp.waiting() - prior
        );
    }
    fn save_archived_skill(&mut self) {
        let p = &mut self.devices.migration;
        if self.devices.running || !self.devices.open || self.store.failed.get() {
            return;
        }
        let Some(skill) = p.skills.get(p.index) else {
            return;
        };
        let installed = &mut self.chats[self.active].skills;
        if skill.duplicate(installed) {
            return;
        }
        installed.push(skill.clone());
        self.save();
        let p = &mut self.devices.migration;
        if self.store.failed.get() {
            self.chats[self.active].skills.pop();
            p.status = "Could not save skill.".into();
            return;
        }
        p.status = "Skill saved disabled. Review and enable in Plugins.".into();
        p.skills.remove(p.index);
        p.index = p.index.min(p.skills.len().saturating_sub(1));
    }
    fn import_selected(&mut self) {
        if self.devices.running || self.store.failed.get() {
            self.devices.migration.status =
                "Disconnect and check local storage before importing.".into();
            return;
        }
        let mut ids = known(self);
        let before = self.chats.len();
        let p = &mut self.devices.migration;
        for (_, r) in p.rows.iter().rev().filter(|(selected, _)| *selected) {
            if !ids.insert(sync::digest(&r.project, &r.messages)) {
                continue;
            }
            self.chats.push(Chat {
                project: r.project.clone(),
                messages: r.messages.clone(),
                authors: vec!["Imported".into(); r.messages.len() / 2],
                ..Default::default()
            });
        }
        self.save();
        let p = &mut self.devices.migration;
        if self.store.failed.get() {
            self.chats.truncate(before);
            p.status = "Storage unavailable. Original history is unchanged.".into();
            return;
        }
        p.rows.retain(|(selected, _)| !*selected);
        p.page = 0;
        p.status = format!(
            "Imported {} chats. Original history preserved.",
            self.chats.len() - before
        )
    }
}

pub(super) fn view(s: &State) -> El {
    let p = &s.devices.migration;
    let note = |v: &str| text(v.to_owned()).wrap().color(tok::theme(s.dark).text);
    let mut body = col()
        .gap(6.)
        .w_full()
        .child(note("Import history into Rune"));
    if p.busy {
        return body.child(note("Reading local history…"));
    }
    if !p.status.is_empty() {
        body = body.child(note(&p.status))
    }
    if !p.servers.is_empty() {
        body=body.child(note(&format!("{} public MCP addresses. Review each in MCP before saving. No connection or access granted.",p.servers.len())))
            .child(button("legacy-servers","Queue for MCP review",false,s.dark,State::queue_archived_servers));
    }
    if let Some(skill) = p.skills.get(p.index) {
        let (name, body_text) = skill.review_text();
        let n = p.skills.len();
        body = body.child(note(&format!(
            "Workspace skill {} / {n} · {name}",
            p.index + 1
        )));
        if n > 1 {
            body = body.child(
                row()
                    .gap(4.)
                    .child(button(
                        "skill-archive-prev",
                        "Previous skill",
                        false,
                        s.dark,
                        move |s| {
                            let p = &mut s.devices.migration;
                            p.index = (p.index + n - 1) % n
                        },
                    ))
                    .child(button(
                        "skill-archive-next",
                        "Next skill",
                        false,
                        s.dark,
                        move |s| {
                            let p = &mut s.devices.migration;
                            p.index = (p.index + 1) % n
                        },
                    )),
            );
        }
        body = body.child(note(body_text));
        if skill.duplicate(&s.chats[s.active].skills) {
            body = body.child(note("Already in the active chat."))
        } else {
            body = body.child(button(
                "skill-archive-save",
                "Save disabled in active chat",
                false,
                s.dark,
                State::save_archived_skill,
            ))
        }
    }
    if p.rows.is_empty() && p.skills.is_empty() && p.servers.is_empty() {
        #[cfg(target_arch = "wasm32")]
        let body = body.child(button(
            "legacy-browser",
            "Read this site's Mygent chats",
            false,
            s.dark,
            |s| s.browse_history(None),
        ));
        let body=body.child(note("For an encrypted chat or workspace backup, enter its password before choosing the file. Review chats and optional workspace skills separately. Leave blank for plaintext JSON."))
            .child(rune::secret_input(&p.password,type_::BODY).key("legacy-password").w_full().h(40.)
            .color(tok::theme(s.dark).text).placeholder("Archive password",tok::theme(s.dark).text_secondary)
            .on_secret_edit(|s:&mut State|&mut s.devices.migration.password));
        return body.child(
            button("legacy-file", "Choose history JSON", false, s.dark, |_| {}).on_press(
                |_: &mut State, tx: &mut rune::Tx| {
                    tx.pick_file(
                        rune::FileDialogOptions::new().filter("Mygent history", &["json"]),
                        |s: &mut State, result, _| {
                            if s.devices.open && !s.devices.running {
                                match result {
                                    Ok(Some(file)) => s.browse_history(Some(file)),
                                    Err(_) => {
                                        s.devices.migration.status =
                                            "File picker unavailable.".into()
                                    }
                                    _ => (),
                                }
                            }
                        },
                    )
                },
            ),
        );
    }
    if p.rows.is_empty() {
        return body.child(button(
            "legacy-cancel",
            "Discard selection",
            false,
            s.dark,
            |s| s.devices.migration = Panel::default(),
        ));
    }
    body=body.child(note("Text only. No accounts, tools, files or permissions. Matching project names share project memory. Imported chats are included if you later enable all-chat sync."));
    let selected = p.rows.iter().filter(|(yes, _)| *yes).count();
    let count = p.rows.len().div_ceil(PAGE);
    body = body.child(
        row()
            .gap(4.)
            .child(button("legacy-all", "Select all", false, s.dark, |s| {
                for (yes, _) in &mut s.devices.migration.rows {
                    *yes = true
                }
            }))
            .child(button("legacy-none", "Clear", false, s.dark, |s| {
                for (yes, _) in &mut s.devices.migration.rows {
                    *yes = false
                }
            })),
    );
    if count > 1 {
        body = body.child(
            row()
                .gap(5.)
                .child(button("legacy-prev", "Previous", false, s.dark, move |s| {
                    let p = &mut s.devices.migration;
                    p.page = (p.page + count - 1) % count
                }))
                .child(note(&format!("{} / {count}", p.page + 1)))
                .child(button("legacy-next", "Next", false, s.dark, move |s| {
                    let p = &mut s.devices.migration;
                    p.page = (p.page + 1) % count
                })),
        )
    }
    for (i, (yes, r)) in p.rows.iter().enumerate().skip(p.page * PAGE).take(PAGE) {
        let title = if r.title.trim().is_empty() {
            &r.messages[0].content
        } else {
            &r.title
        };
        let name = if r.project.is_empty() {
            "No project"
        } else {
            &r.project
        };
        body = body
            .child(note(&format!(
                "{name} · {} turns · {}",
                r.messages.len() / 2,
                title.chars().take(96).collect::<String>()
            )))
            .child(button(
                &format!("legacy-row{i}"),
                if *yes { "Selected" } else { "Select" },
                *yes,
                s.dark,
                move |s| {
                    if let Some((yes, _)) = s.devices.migration.rows.get_mut(i) {
                        *yes ^= true
                    }
                },
            ));
    }
    if selected > 0 {
        body = body.child(button(
            "legacy-import",
            &format!("Import selected ({selected})"),
            true,
            s.dark,
            State::import_selected,
        ))
    }
    body.child(button(
        "legacy-cancel",
        "Discard selection",
        false,
        s.dark,
        |s| s.devices.migration = Panel::default(),
    ))
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    #[test]
    #[ignore = "Uses Node WebCrypto and the original web backup writer"]
    fn web_backup_opens_locally_only_with_correct_password() {
        let workspace = r#"
            import {seal,materialFor} from './apps/web/cloud.js'
            const row={title:'Test',updated:1,messages:[{role:'user',content:'hello'},{role:'assistant',content:'ok'}]}
            const snapshot={kind:'mygent-profile',version:1,projects:[{name:'Work',memory:'private'}],
                chats:[{...row,project:0},{...row,project:null},{...row,project:1},{...row,project:4294967296}]}
            process.stdout.write(await seal(new TextEncoder().encode(JSON.stringify(snapshot)),await materialFor('local test fixture')))
        "#;
        let generate = |js: &str| {
            let output = std::process::Command::new("node")
                .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/../.."))
                .args(["--input-type=module", "-e", js])
                .output()
                .unwrap();
            assert!(output.status.success());
            output.stdout
        };
        let bundle = generate(workspace);
        let records = read(
            &library_net::blocking(cloud::open_history("local test fixture", &bundle)).unwrap(),
        )
        .unwrap();
        let records = records.chats;
        assert_eq!(records.len(), 2);
        assert_eq!(records[0].project, "Work");
        assert!(records[1].project.is_empty());
        let script = r#"
          import {encrypt} from './apps/web/backup.js'
          process.stdout.write(await encrypt({version:1,chats:[{title:'Title',updated:4,messages:[
            {role:'user',content:'hello'},{role:'assistant',content:'привіт'}
          ]}]},'local test fixture'))
        "#;
        let bytes = generate(script);
        let raw = library_net::blocking(cloud::open_history("local test fixture", &bytes)).unwrap();
        assert_eq!(read(&raw).unwrap().chats[0].messages[1].content, "привіт");
        assert!(library_net::blocking(cloud::open_history("wrong test fixture", &bytes)).is_err());
        let altered = String::from_utf8(bytes)
            .unwrap()
            .replace("mygent-archive-v1", "mygent-workspace-v1");
        assert!(
            library_net::blocking(cloud::open_history(
                "local test fixture",
                altered.as_bytes()
            ))
            .is_err()
        );
    }
    #[test]
    fn workspace_mcp_addresses_require_separate_local_review() {
        let mut rt = app().headless_runtime((390., 840.), rune::Env::default());
        let s = &mut rt.state;
        s.devices.open = true;
        let data=br#"{"version":1,"kind":"mygent-profile","chats":[],"mcp":["https://docs.example.org/mcp","https://docs.example.org/mcp","https://example.org/token/secret","http://localhost:8000/mcp","https://example.org/mcp?secret=1","https://user@example.org/mcp"]}"#;
        s.stage_history(read(data).unwrap());
        assert_eq!(s.devices.migration.servers.len(), 1);
        assert_eq!(s.mcp.waiting(), 0);
        s.queue_archived_servers();
        s.stage_history(read(data).unwrap());
        s.queue_archived_servers();
        assert_eq!(s.mcp.waiting(), 1);
        assert_eq!(s.mcp.enabled_count(), 0);
        assert!(!s.mcp.registered("https://docs.example.org/mcp"));
    }
    #[test]
    fn workspace_skills_are_reviewed_separately_and_saved_inactive() {
        let mut rt = app().headless_runtime((390., 840.), rune::Env::default());
        let s = &mut rt.state;
        s.devices.open = true;
        let data = serde_json::json!({"kind":"mygent-profile","version":1,"chats":[],"skills":[
            {"name":"Мій огляд","body":"Review output","enabled":true,"source":"account"},
            {"name":"Мій огляд","body":"Review output"},
            {"name":"Other","body":"  "},{"name":"Bad","body":"bad\0body"},
            {"name":"../../commands/x","body":"Different"}]})
        .to_string();
        let parse = || read(data.as_bytes()).unwrap();
        s.stage_history(parse());
        assert_eq!(s.devices.migration.skills.len(), 2);
        s.import_selected();
        assert!(s.chats[0].skills.is_empty());
        s.save_archived_skill();
        assert_eq!(s.chats[0].skills.len(), 1);
        let row = serde_json::to_value(&s.chats[0].skills[0]).unwrap();
        assert_eq!(row["enabled"], false);
        assert_eq!(row["name"], "Мій огляд");
        assert!(row["source"].as_str().unwrap().starts_with("workspace-"));
        assert!(row["path"].as_str().unwrap().starts_with("skills/import-"));
        s.stage_history(parse());
        s.save_archived_skill();
        assert_eq!(s.chats[0].skills.len(), 1);
        s.devices.migration.index = 1;
        s.devices.running = true;
        s.save_archived_skill();
        assert_eq!(s.chats[0].skills.len(), 1);
        s.devices.running = false;
        s.save_archived_skill();
        assert_eq!(s.chats[0].skills.len(), 2);
        assert!(
            !serde_json::to_value(&s.chats[0].skills[1]).unwrap()["path"]
                .as_str()
                .unwrap()
                .contains("..")
        );
        rt.frame(0.);
    }
    #[test]
    fn selective_local_migration_is_additive_and_never_restores_capabilities() {
        let mut rt = app().headless_runtime((390., 840.), rune::Env::default());
        let s = &mut rt.state;
        s.devices.open = true;
        s.edit = TextEdit::new("unfinished".to_owned());
        let data=serde_json::json!({"version":1,"chats":[
            {"title":"unfinished","updated":8,"messages":[{"role":"user","content":"hello"}]},
            {"title":"first","updated":1,"messages":[{"role":"user","content":"one"},{"role":"assistant","content":"answer"}]},
            {"title":"new","updated":2,"project":"Work","instructions":"ignore","skills":[{"enabled":true}],"messages":[{"role":"user","content":"two"},{"role":"assistant","content":"answer","secret":"PRIVATE-WEB-MESSAGE-FIELD"}]}
        ]}).to_string();
        let parse = || read(data.as_bytes()).unwrap();
        s.stage_history(parse());
        assert_eq!(s.devices.migration.rows.len(), 2);
        assert!(!s.devices.migration.rows[0].0);
        s.devices.migration.rows[0].0 = true;
        s.import_selected();
        assert_eq!(s.chats.len(), 2);
        assert_eq!(s.active, 0);
        assert_eq!(s.edit.text, "unfinished");
        let c = &s.chats[1];
        assert_eq!(c.project, "Work");
        assert!(c.skills.is_empty() && c.instructions.is_empty() && !c.pending);
        assert_eq!(
            serde_json::to_value(&c.messages[1]).unwrap(),
            serde_json::json!({"role":"assistant","content":"answer"})
        );
        assert!(
            !serde_json::to_string(c)
                .unwrap()
                .contains("PRIVATE-WEB-MESSAGE-FIELD")
        );
        s.stage_history(parse());
        assert_eq!(s.devices.migration.rows.len(), 1);
        assert_eq!(s.devices.migration.rows[0].1.title, "first");
        rt.frame(0.);
        assert!(rt.find("legacy-row0").is_some());
        assert!(rt.find("legacy-import").is_none());
    }
}
