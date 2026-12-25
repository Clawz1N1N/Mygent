//! Profile selection is local. Never put a label, home directory or session token in a prompt.
use super::*;
use std::collections::BTreeMap;

#[derive(Default, Serialize, Deserialize)]
pub struct Accounts {
    selected: BTreeMap<String, String>,
    pub(super) labels: BTreeMap<String, String>,
    #[serde(skip)]
    pub available: Vec<String>,
    #[serde(skip)]
    pub notice: String,
    #[serde(skip)]
    pub pending: bool,
    #[serde(skip)]
    #[cfg(not(target_arch = "wasm32"))]
    transfer: Option<Plugin>,
    #[serde(skip)]
    #[cfg(not(target_arch = "wasm32"))]
    pub progress: String,
    #[serde(skip)]
    #[cfg(not(target_arch = "wasm32"))]
    pub paused: bool,
}

#[cfg(not(target_arch = "wasm32"))]
pub fn valid(id: &str) -> bool {
    id.len() <= 40
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}
impl Accounts {
    pub fn id(&self, p: Provider) -> String {
        self.selected.get(p.name()).cloned().unwrap_or_default()
    }
    pub fn name(&self, p: Provider, id: &str) -> String {
        if p == Provider::Api {
            return p.name().into();
        }
        if let Some(id) = id.strip_prefix('@') {
            return format!("Shared · {}", id.chars().take(6).collect::<String>());
        }
        let key = format!("{}/{id}", p.name());
        if id.is_empty()
            && (cfg!(any(target_os = "android", target_os = "ios")) || p == Provider::PeerApi)
        {
            return "No shared model selected".into();
        }
        let fallback = if id.is_empty() {
            "This computer".into()
        } else {
            format!("Private · {}", id.chars().take(10).collect::<String>())
        };
        self.labels.get(&key).cloned().unwrap_or(fallback)
    }
    pub fn author(&self, p: Provider, label: String) -> String {
        if p == Provider::Api {
            return label;
        }
        format!("{label} · {}", self.name(p, &self.id(p)))
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub mod host {
    use super::*;
    use serde_json::Value;
    #[derive(Clone)]
    struct Link {
        origin: String,
        token: Option<String>,
    }
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    fn host_files(root: &std::path::Path, os: &str) -> (std::path::PathBuf, std::path::PathBuf) {
        let (service, node) = match os {
            "macos" => (root.join("../Resources/host"), root.join("../Helpers/node")),
            "linux" => (
                root.join("../lib/mygent"),
                root.join("../lib/mygent/runtime/node"),
            ),
            _ => (root.to_owned(), root.join("runtime/node.exe")),
        };
        (service.join("tools/rune-subscriptions.mjs"), node)
    }
    #[cfg(all(
        test,
        any(target_os = "windows", target_os = "macos", target_os = "linux")
    ))]
    #[test]
    fn unix_host_follows_the_executable_not_the_working_directory() {
        let bin = std::path::Path::new("Mygent/bin");
        let (script, node) = host_files(bin, "linux");
        assert_eq!(
            script,
            bin.join("../lib/mygent/tools/rune-subscriptions.mjs")
        );
        assert_eq!(node, bin.join("../lib/mygent/runtime/node"));
        let (script, node) = host_files(bin, "macos");
        assert_eq!(
            script,
            bin.join("../Resources/host/tools/rune-subscriptions.mjs")
        );
        assert_eq!(node, bin.join("../Helpers/node"));
    }
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    fn private() -> Result<Link, String> {
        use std::{
            io::{BufRead, BufReader, Read},
            process::{Child, Command, Stdio},
            sync::{Mutex, mpsc},
            time::Duration,
        };
        static SERVICE: Mutex<Option<(Child, Link)>> = Mutex::new(None);
        let mut slot = SERVICE
            .lock()
            .map_err(|_| "Subscription service unavailable")?;
        if let Some((proc, link)) = slot.as_mut()
            && matches!(proc.try_wait(), Ok(None))
        {
            return Ok(link.clone());
        }
        let dir = std::env::current_exe().map_err(|_| "Cannot locate Mygent")?;
        let root = dir.parent().ok_or("Invalid Mygent directory")?;
        let (mut script, mut node) = host_files(root, std::env::consts::OS);
        if !script.is_file() && root.join("tools/rune-subscriptions.mjs").is_file() {
            script = root.join("tools/rune-subscriptions.mjs");
            node = root
                .join("runtime")
                .join(if cfg!(windows) { "node.exe" } else { "node" });
        }
        if cfg!(debug_assertions) && !script.is_file() {
            script = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../tools/rune-subscriptions.mjs")
        }
        if !script.is_file() {
            return Err("Missing Mygent subscription host.".into());
        }
        let exe = if cfg!(windows) { "node.exe" } else { "node" };
        if !node.is_file() {
            if !cfg!(debug_assertions) && !cfg!(windows) {
                return Err(
                    "Bundled subscription runtime is missing. Restore the application files."
                        .into(),
                );
            }
            node = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
                .filter(|d| d.is_absolute())
                .map(|d| d.join(exe))
                .find(|p| p.is_file())
                .ok_or("Node runtime unavailable")?;
        }
        let mut cmd = Command::new(node);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let mut child = cmd
            .arg(&script)
            .env_remove("NODE_OPTIONS")
            .env_remove("NODE_PATH")
            .env_remove("MYGENT_CLOUD_URL")
            .env_remove("MYGENT_CLOUD_TOKEN")
            .env_remove("MYGENT_CLOUD_PASSPHRASE")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .current_dir(script.parent().unwrap())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| "Could not start Mygent subscription host")?;
        let mut err = child.stderr.take().unwrap();
        std::thread::spawn(move || {
            let _ = std::io::copy(&mut err, &mut std::io::sink());
        });
        let pipe = child.stdout.take().unwrap();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut line = String::new();
            if BufReader::new(pipe.take(128)).read_line(&mut line).is_ok() {
                let _ = tx.send(line);
            }
        });
        let msg = rx.recv_timeout(Duration::from_secs(10)).unwrap_or_default();
        let Ok(link) = parse_link(&msg) else {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Mygent subscription host did not start.".into());
        };
        *slot = Some((child, link.clone()));
        Ok(link)
    }
    fn parse_link(msg: &str) -> Result<Link, String> {
        let parts = msg
            .trim()
            .split_once(' ')
            .and_then(|(p, t)| Some((p.parse::<u16>().ok()?, t)));
        let Some((port, token)) = parts
            .filter(|(p, t)| *p > 0 && t.len() == 64 && t.bytes().all(|b| b.is_ascii_hexdigit()))
        else {
            return Err("Invalid private host handshake".into());
        };
        let link = Link {
            origin: format!("http://127.0.0.1:{port}"),
            token: Some(token.into()),
        };
        Ok(link)
    }
    fn link() -> Result<Link, String> {
        #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
        if std::env::var("MYGENT_RUNE_HOST").as_deref() == Ok("offline") {
            return Err("Private account service could not start. Check write access to the Mygent data folder and restart. Local and API models are still available.".into());
        }
        #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
        if std::env::var("MYGENT_RUNE_HOST").as_deref() == Ok("parent") {
            static PARENT: std::sync::OnceLock<Result<Link, String>> = std::sync::OnceLock::new();
            return PARENT
                .get_or_init(|| {
                    use std::io::Read;
                    let mut text = String::new();
                    std::io::stdin()
                        .take(128)
                        .read_to_string(&mut text)
                        .map_err(|_| "Unable to contact launcher")?;
                    parse_link(&text)
                })
                .clone();
        }
        #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
        if std::env::var("MYGENT_RUNE_HOST").as_deref() != Ok("external") {
            return private();
        }
        Ok(Link {
            origin: "http://127.0.0.1:17347".into(),
            token: None,
        })
    }
    pub fn request(
        key: &str,
        id: &str,
        timeout: u64,
    ) -> Result<ureq::RequestBuilder<ureq::typestate::WithBody>, String> {
        if !valid(id) || !valid(key) || key.is_empty() {
            return Err("Invalid account route".into());
        }
        if cfg!(any(target_os = "android", target_os = "ios")) {
            return Err("Choose a subscription shared by your paired desktop in Devices.".into());
        }
        let link = link()?;
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .max_redirects(0)
            .proxy(None)
            .timeout_global(Some(std::time::Duration::from_secs(timeout)))
            .build()
            .into();
        let suffix = if id.is_empty() {
            String::new()
        } else {
            format!("/{id}")
        };
        let mut req = agent
            .post(format!("{}/bridge/{key}{suffix}", link.origin))
            .header("Origin", link.origin.as_str())
            .header("X-Mygent-Client", "desktop-v1")
            .header("Content-Type", "application/json");
        if let Some(token) = link.token {
            req = req.header("X-Mygent-Session", token)
        }
        Ok(req)
    }
    pub fn connection_error(v: &Value) -> Option<&'static str> {
        match v["code"].as_str()? {
            "temporary-directory" => Some(
                "The account service cannot create a private temporary folder. Check write access or open Mygent through its desktop launcher.",
            ),
            "profile-access" => Some(
                "The CLI cannot access this profile. Open Mygent through its desktop launcher or choose another account.",
            ),
            _ => None,
        }
    }
    pub fn call(key: &str, id: &str) -> Result<Value, String> {
        let mut r = request(
            key,
            id,
            if key.ends_with("-install") {
                1800
            } else if key == "copilot-connect" {
                240
            } else if key.ends_with("login") {
                190
            } else {
                40
            },
        )?
        .send_json(serde_json::json!({}))
        .map_err(|e| match e {
            ureq::Error::StatusCode(409) => "Account is busy. Retry shortly.",
            _ => "Account service unavailable. Check the Mygent host.",
        })?;
        let v: Value = r
            .body_mut()
            .with_config()
            .limit(1024 * 1024)
            .read_json()
            .map_err(|_| "Invalid account response")?;
        if let Some(reason) = connection_error(&v) {
            return Err(reason.into());
        }
        if v["error"].is_string() {
            return Err(
                "Account unavailable. Check the official provider plugin and sign-in.".into(),
            );
        }
        Ok(v)
    }
    pub fn label(v: &Value) -> Option<String> {
        let s = v["displayName"]
            .as_str()
            .or_else(|| v["username"].as_str())?
            .trim();
        (!s.is_empty() && s.len() <= 254 && !s.contains(char::is_control)).then(|| s.to_owned())
    }
    pub fn key(p: Provider, op: &str, id: &str) -> String {
        match p {
            Provider::Antigravity => format!("agy-{op}"),
            Provider::Copilot if op == "login" => "copilot-connect".into(),
            Provider::Copilot => format!("copilot-{op}"),
            Provider::Codex if op == "login" && !id.is_empty() => "profile-login".into(),
            _ => op.into(),
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl State {
    pub(crate) fn select_profile(&mut self, id: String) {
        self.accounts
            .selected
            .insert(self.provider.name().into(), id);
        self.catalog.reset();
        self.model = TextEdit::default();
        self.save();
    }
    #[cfg(not(target_arch = "wasm32"))]
    fn account_action(&mut self, create: bool) {
        if self.accounts.pending
            || self.accounts.transfer.is_some()
            || matches!(self.provider, Provider::Api | Provider::PeerApi)
            || (create && self.provider == Provider::Copilot)
        {
            return;
        }
        let p = self.provider;
        let previous = self.accounts.id(p);
        if !create {
            self.revoke_profile(p, &previous);
        }
        self.accounts.pending = true;
        self.accounts.notice = "Complete sign-in in the official provider window.".into();
        self.catalog.reset();
        let h = self.handle.clone();
        std::thread::spawn(move || {
            let mut id = previous.clone();
            let result = (|| -> Result<serde_json::Value, String> {
                if create {
                    let r = host::call(&host::key(p, "create-profile", ""), "")?;
                    id = r["profile"]
                        .as_str()
                        .filter(|s| !s.is_empty() && valid(s))
                        .ok_or("Could not create a private profile")?
                        .to_owned()
                }
                let mut r = host::call(&host::key(p, "login", &id), &id)?;
                let expected = if p == Provider::Copilot {
                    "copilot"
                } else if p == Provider::Codex {
                    "chatgpt"
                } else {
                    "antigravity"
                };
                if r["result"]["login"] != expected {
                    return Err("Sign-in did not complete.".into());
                }
                Ok(r["result"].take())
            })();
            h.update(move |s, _| {
                s.accounts.pending = false;
                s.accounts.notice = String::new();
                if let Ok(data) = &result
                    && let Some(name) = host::label(data)
                {
                    s.accounts.labels.insert(format!("{}/{id}", p.name()), name);
                }
                if p != s.provider || previous != s.accounts.id(p) {
                    s.save();
                    return;
                }
                if !id.is_empty() && !s.accounts.available.contains(&id) {
                    s.accounts.available.push(id.clone())
                }
                match result {
                    Ok(_) => {
                        s.select_profile(id);
                        s.fetch_models()
                    }
                    Err(e) => s.accounts.notice = e,
                }
            });
        });
    }
}
#[cfg(target_arch = "wasm32")]
pub fn panel(_: &State) -> El {
    col()
}
#[cfg(not(target_arch = "wasm32"))]
pub fn panel(s: &State) -> El {
    let mut out = col().w_full().gap(6.);
    if s.provider == Provider::Api
        && cfg!(any(
            target_os = "windows",
            target_os = "macos",
            target_os = "linux"
        ))
    {
        let note = |v: String| {
            text(v)
                .wrap()
                .font(type_::LABEL)
                .color(tok::theme(s.dark).text_secondary)
        };
        out=out.child(note("Claude Code · Desktop companion. Use the Anthropic API below to chat in Mygent. Opening Claude Code starts its own session.".into()));
        if !s.accounts.pending && s.accounts.transfer.is_none() {
            out = out
                .child(button(
                    "install-claude",
                    "Install Claude Code",
                    false,
                    s.dark,
                    |s| s.install_plugin(Plugin::Claude),
                ))
                .child(button(
                    "status-claude",
                    "Check Claude Code login",
                    false,
                    s.dark,
                    |s| s.claude_action(false),
                ))
                .child(button(
                    "open-claude",
                    "Open Claude Code",
                    false,
                    s.dark,
                    |s| s.claude_action(true),
                ));
        }
        if !s.accounts.notice.is_empty() {
            out = out.child(note(s.accounts.notice.clone()))
        }
    }
    #[cfg(not(target_arch = "wasm32"))]
    if s.provider != Provider::Api {
        let p = s.provider;
        let selected = s.accounts.id(p);
        let note = |v: String| {
            text(v)
                .wrap()
                .color(tok::theme(s.dark).text_secondary)
                .font(type_::LABEL)
        };
        out = out.child(note(format!("Account · {}", s.accounts.name(p, &selected))));
        out = out.child(devices::models::choices(s, Some(p)));
        let mobile = cfg!(any(target_os = "android", target_os = "ios"));
        if mobile || p == Provider::PeerApi || selected.starts_with('@') {
            let available = s.devices.loans.client(&selected).is_some();
            out=out.child(note(if available {
                "This paired computer receives your text requests and runs the selected model. Manage access in Devices.".into()
            }else{
                "Sign in on a Mygent desktop. Pair in Devices, then share the selected model there. CLI credentials stay on the computer.".into()
            })).child(button("shared-profiles","Devices & shared models",false,s.dark,|s|{
                s.settings=false;
                s.devices.open=true;
            }));
            if mobile || p == Provider::PeerApi {
                return out;
            }
            return out.child(button(
                "local-profiles",
                "Use local account",
                false,
                s.dark,
                |s| {
                    s.select_profile(String::new());
                    s.fetch_models()
                },
            ));
        }
        let mut ids = vec![String::new()];
        ids.extend(s.accounts.available.clone());
        if !ids.contains(&selected) {
            ids.push(selected.clone())
        }
        for (i, id) in ids.into_iter().enumerate() {
            let label = s.accounts.name(p, &id);
            out = out.child(button(
                &format!("account-{i}"),
                &label,
                id == selected,
                s.dark,
                move |s| {
                    if s.accounts.pending || s.accounts.id(p) == id {
                        return;
                    }
                    s.accounts.notice.clear();
                    s.select_profile(id.clone());
                    s.fetch_models();
                },
            ));
        }
        if !s.accounts.pending && s.accounts.transfer.is_none() {
            if !s.catalog.loading
                && cfg!(any(
                    target_os = "windows",
                    target_os = "macos",
                    target_os = "linux"
                ))
            {
                out = out.child(button(
                    "provider-install",
                    "Install verified CLI plugin",
                    false,
                    s.dark,
                    State::install_provider,
                ));
            }
            if p != Provider::Copilot {
                out = out.child(button("profile-add", "Add account", true, s.dark, |s| {
                    s.account_action(true)
                }));
            }
            out = out.child(button(
                "profile-login",
                "Sign in to selected account",
                false,
                s.dark,
                |s| s.account_action(false),
            ))
        }
        if !s.accounts.notice.is_empty() {
            out = out.child(note(s.accounts.notice.clone()))
        }
    }
    out
}
#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    #[test]
    #[ignore = "Private Node host requires installed Node"]
    fn private_host_profiles() {
        for p in [Provider::Codex, Provider::Antigravity] {
            let data = host::call(&host::key(p, "profiles", ""), "").unwrap();
            assert!(data["profiles"].is_array());
        }
    }
    #[test]
    #[ignore = "Uses authorized signed-in CLI profiles for read-only query"]
    fn live_profile_metadata() {
        for key in ["status", "agy-status"] {
            let data = host::call(key, "").unwrap();
            assert!(
                host::label(&data["result"]).is_some(),
                "{key}: missing account label"
            );
        }
    }
    #[test]
    fn provider_plugin_controls_use_distinct_routes() {
        for (p, slug) in [
            (Provider::Codex, "codex"),
            (Provider::Antigravity, "agy"),
            (Provider::Copilot, "copilot"),
        ] {
            assert_eq!(
                operation(Plugin::Model(p), "install"),
                format!("plugin-{slug}-install")
            );
        }
        assert_eq!(operation(Plugin::Claude, "pause"), "plugin-claude-pause");
        assert_eq!(host::key(Provider::Copilot, "login", ""), "copilot-connect");
        let mut rt = app().headless_runtime((375., 812.), rune::Env::default());
        rt.state.settings = true;
        rt.state.provider = Provider::Copilot;
        rt.frame(0.);
        assert!(rt.find("profile-login").is_some() && rt.find("profile-add").is_none());
    }
    #[test]
    fn isolated_selection_and_restoration() {
        let mut rt = app().headless_runtime((375., 812.), rune::Env::default());
        let s = &mut rt.state;
        s.provider = Provider::Codex;
        s.select_profile("p-first".into());
        s.accounts
            .labels
            .insert("ChatGPT/p-first".into(), "example@example.test".into());
        s.provider = Provider::Antigravity;
        s.select_profile("a-next".into());
        let stored = s.store.restore().accounts;
        assert_eq!(stored.id(Provider::Codex), "p-first");
        assert_eq!(stored.id(Provider::Antigravity), "a-next");
        assert_eq!(
            stored.name(Provider::Codex, "p-first"),
            "example@example.test"
        );
        assert!(host::request("status", "../other", 1).is_err());
        assert_eq!(
            host::key(Provider::Codex, "login", "p-first"),
            "profile-login"
        );
        assert_eq!(
            host::key(Provider::Antigravity, "login", "a-next"),
            "agy-login"
        );
        s.settings = true;
        rt.frame(0.);
        assert!(rt.find("profile-add").is_some())
    }
}

#[cfg(not(target_arch = "wasm32"))]
#[derive(Clone, Copy, PartialEq)]
enum Plugin {
    Model(Provider),
    Claude,
}
#[cfg(not(target_arch = "wasm32"))]
impl Plugin {
    fn name(self) -> &'static str {
        match self {
            Self::Model(p) => p.name(),
            Self::Claude => "Claude Code",
        }
    }
}
#[cfg(not(target_arch = "wasm32"))]
fn operation(p: Plugin, action: &str) -> String {
    format!(
        "plugin-{}-{action}",
        match p {
            Plugin::Model(Provider::Codex) => "codex",
            Plugin::Model(Provider::Copilot) => "copilot",
            Plugin::Model(Provider::Antigravity) => "agy",
            Plugin::Claude => "claude",
            _ => return String::new(),
        }
    )
}
#[cfg(not(target_arch = "wasm32"))]
impl State {
    fn claude_action(&mut self, open: bool) {
        if self.accounts.pending || self.accounts.transfer.is_some() {
            return;
        }
        self.accounts.pending = true;
        self.accounts.notice = "Contacting Claude Code…".into();
        let h = self.handle.clone();
        std::thread::spawn(move || {
            let reply = host::call(if open { "claude-open" } else { "claude-status" }, "");
            h.update(move |s, _| {
                s.accounts.pending = false;
                s.accounts.notice = match reply {
                    Ok(v) if open && v["result"]["opened"] == true => {
                        "Claude Code opened separately.".into()
                    }
                    Ok(v) if v["result"]["loggedIn"] == true => format!(
                        "Claude Code signed in · {}",
                        v["result"]["plan"].as_str().unwrap_or("plan unavailable")
                    ),
                    Ok(_) => "Sign in through Claude Code.".into(),
                    Err(e) => e,
                };
            })
        });
    }
    fn install_provider(&mut self) {
        self.install_plugin(Plugin::Model(self.provider))
    }
    fn install_plugin(&mut self, p: Plugin) {
        if matches!(p, Plugin::Model(Provider::Api | Provider::PeerApi))
            || self.accounts.transfer.is_some()
            || self.accounts.pending
            || self.catalog.loading
        {
            return;
        }
        self.accounts.transfer = Some(p);
        self.accounts.paused = false;
        self.accounts.progress = "Connecting…".into();
        self.accounts.notice.clear();
        let h = self.handle.clone();
        std::thread::spawn(move || {
            let (tx, rx) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let result = host::call(&operation(p, "install"), "");
                let _ = tx.send(result);
            });
            let result = loop {
                match rx.recv_timeout(std::time::Duration::from_millis(500)) {
                    Ok(done) => break done,
                    Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                        break Err("Download interrupted.".into());
                    }
                    Err(_) => {}
                }
                if let Ok(data) = host::call(&operation(p, "progress"), "") {
                    let phase = data["phase"].as_str().unwrap_or("connecting");
                    let paused = phase == "paused";
                    let size = |k: &str| data[k].as_u64().unwrap_or(0) as f64 / 1048576.;
                    let progress = if size("total") > 0. {
                        format!(
                            "{phase} · {:.1} / {:.1} MiB",
                            size("received"),
                            size("total")
                        )
                    } else {
                        format!("{phase} · {:.1} MiB", size("received"))
                    };
                    h.update(move |s, _| {
                        if s.accounts.transfer == Some(p) {
                            s.accounts.progress = progress;
                            s.accounts.paused = paused
                        }
                    })
                }
            };
            h.update(move |s, _| {
                s.accounts.transfer = None;
                s.accounts.paused = false;
                s.accounts.notice = match result {
                    Ok(v) if v["installed"] == true => {
                        format!("{} plugin verified and installed.", p.name())
                    }
                    Ok(_) => {
                        "Installation cancelled or failed. Check the connection and retry.".into()
                    }
                    Err(e) => e,
                };
            })
        });
    }
    fn control_provider(&mut self, action: &'static str) {
        let Some(p) = self.accounts.transfer else {
            return;
        };
        std::thread::spawn(move || {
            let _ = host::call(&operation(p, action), "");
        });
    }
}
#[cfg(not(target_arch = "wasm32"))]
pub fn progress(s: &State) -> Option<El> {
    let p = s.accounts.transfer?;
    let paused = s.accounts.paused;
    let t = tok::theme(s.dark);
    Some(
        col()
            .w_full()
            .padding(8.)
            .radius(10.)
            .fill(t.card)
            .gap(6.)
            .child(
                text(format!("{} · {}", p.name(), s.accounts.progress))
                    .wrap()
                    .font(type_::LABEL)
                    .color(t.text),
            )
            .child(
                row()
                    .gap(5.)
                    .child(button(
                        "pause-provider",
                        if paused { "Resume" } else { "Pause" },
                        false,
                        s.dark,
                        move |s| s.control_provider(if paused { "resume" } else { "pause" }),
                    ))
                    .child(button("cancel-provider", "Cancel", false, s.dark, |s| {
                        s.control_provider("cancel")
                    })),
            ),
    )
}
