//! Immutable compressed chat objects and an encrypted conditional index.
use super::*;
use flate2::{Compression, read::GzDecoder, write::GzEncoder};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    io::{Read, Write},
};
#[path = "cloud_folder.rs"]
mod folder;
#[path = "cloud_transport.rs"]
mod transport;
pub(crate) async fn open_history(pass: &str, data: &[u8]) -> Result<Vec<u8>> {
    folder::open_blob(pass, data, &["mygent-archive-v1", "mygent-workspace-v1"]).await
}
pub(super) const SETTINGS: &str = "00000000000000000000000000000000";
pub(super) fn modern(base: &str) -> bool {
    matches!(base, "google" | "onedrive" | "dropbox") || base.starts_with("dav+")
}
pub(super) fn valid_base(base: &str) -> bool {
    base.len() <= 1024
        && (matches!(base, "google" | "onedrive" | "dropbox")
            || api::validate(base.strip_prefix("dav+").unwrap_or(base)).is_ok())
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Settings {
    pub version: u8,
    pub kind: String,
    pub dark: bool,
    pub agents: Vec<profiles::Shared>,
}
impl Settings {
    fn validate(&self) -> Result<()> {
        if self.kind != "mygent-settings"
            || self.version != 1
            || profiles::Book::default()
                .stage(self.agents.clone())
                .is_err()
        {
            return Err(OPEN.into());
        }
        Ok(())
    }
}

const MAX: usize = 8 * 1024 * 1024;
const RAW: usize = 24 * 1024 * 1024;
const OPEN: &str = "Check your passphrase or archive integrity.";
const NETWORK: &str = "Storage unavailable. Check HTTPS, permissions and CORS.";
const INDEX: &str = "index.mgb";
type Result<T> = std::result::Result<T, String>;
pub(super) type Index = BTreeMap<String, Entry>;
#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Entry {
    pub file: String,
    pub digest: String,
    pub project: String,
    pub title: String,
    pub turns: usize,
    pub pending: bool,
}
impl Entry {
    fn check_update(&self, last: Option<&str>, messages: usize) -> Result<()> {
        if last != Some(self.digest.as_str()) {
            return Err(
                "A different revision exists. Review it, or start a separate backup.".into(),
            );
        }
        // Recovery and failed sends may move the last request into a private
        // local draft. Never replace its cloud checkpoint with a shorter chat.
        if messages < self.turns {
            return Err(
                "Longer cloud history preserved. Review the checkpoint or resume the turn.".into(),
            );
        }
        Ok(())
    }
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Snapshot {
    #[serde(skip)]
    pub verify_previous: bool,
    version: u8,
    pub project: String,
    pub messages: Vec<Message>,
    pub pending: bool,
    pub exchanges: Vec<team::Exchange>,
    pub calls: Vec<usage::Usage>,
    pub prompts: Vec<String>,
    #[serde(default)]
    pub requests: Vec<Vec<usize>>,
    pub code: Vec<(String, String)>,
}
impl Snapshot {
    pub fn read(chat: &Chat) -> Self {
        Self {
            version: 1,
            verify_previous: true,
            project: chat.project.clone(),
            messages: chat.messages.clone(),
            pending: chat.pending,
            exchanges: chat.exchanges.clone(),
            calls: chat.calls.clone(),
            prompts: chat.backup.prompts.clone(),
            requests: chat.backup.requests.clone(),
            code: chat.backup.code.clone(),
        }
    }
    fn valid(&self) -> bool {
        self.version == 1
            && self.messages.len() <= 100000
            && self.project.len() <= 1024
            && self.messages.len() % 2 == usize::from(self.pending)
            && self
                .messages
                .iter()
                .enumerate()
                .all(|(i, m)| m.role == if i % 2 == 0 { "user" } else { "assistant" })
            && self
                .requests
                .iter()
                .flatten()
                .all(|i| *i < self.prompts.len())
            && self.code.len() <= 500
            && self.code.iter().map(|(_, v)| v.len()).sum::<usize>() <= 5 * 1024 * 1024
            && self
                .code
                .iter()
                .map(|(k, _)| k)
                .collect::<std::collections::HashSet<_>>()
                .len()
                == self.code.len()
            && self.code.iter().all(|(name, text)| {
                !name.is_empty()
                    && name.len() <= 1024
                    && name
                        .split('/')
                        .all(|part| !matches!(part, "" | "." | "..") && part.len() <= 128)
                    && !name.contains(['\\', ':'])
                    && !name.contains(char::is_control)
                    && text.len() <= 131072
                    && !text.contains('\0')
            })
    }
    pub fn restore(mut self) -> Chat {
        let draft = if self.pending {
            self.messages.pop().map(|m| m.content).unwrap_or_default()
        } else {
            String::new()
        };
        Chat {
            project: self.project,
            authors: vec!["Imported".into(); self.messages.len() / 2],
            messages: self.messages,
            draft,
            exchanges: self.exchanges,
            calls: self.calls,
            backup: Backup {
                code: self.code,
                prompts: self.prompts,
                requests: self.requests,
                ..Default::default()
            },
            ..Default::default()
        }
    }
}
pub(super) fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
pub(super) fn random_id() -> Result<String> {
    Ok(digest(&transport::random::<32>()?))
}
fn id_ok(id: &str) -> bool {
    id.len() == 64 && id.bytes().all(|b| b.is_ascii_hexdigit())
}
fn checked_tag(s: &str) -> bool {
    s.len() <= 512
        && s.len() >= 2
        && s.starts_with('"')
        && s.ends_with('"')
        && s.as_bytes()[1..s.len() - 1]
            .iter()
            .all(|&b| b.is_ascii_graphic() && b != b'"')
}
fn encode(data: &impl Serialize) -> Result<Vec<u8>> {
    let raw = serde_json::to_vec(data).map_err(|_| "Invalid backup data.")?;
    if raw.len() > RAW {
        return Err("Backup exceeds 24 MiB before compression.".into());
    }
    let mut gz = GzEncoder::new(Vec::new(), Compression::fast());
    gz.write_all(&raw).map_err(|_| "Compression failed")?;
    let zipped = gz.finish().map_err(|_| "Compression failed")?;
    if zipped.len() + 48 > MAX {
        return Err("Compressed backup exceeds 8 MiB.".into());
    }
    Ok(zipped)
}
fn decode<T: serde::de::DeserializeOwned>(bytes: &[u8]) -> Result<T> {
    let mut raw = Vec::new();
    GzDecoder::new(bytes)
        .take((RAW + 1) as u64)
        .read_to_end(&mut raw)
        .map_err(|_| OPEN)?;
    if raw.len() > RAW {
        return Err(OPEN.into());
    }
    serde_json::from_slice(&raw).map_err(|_| OPEN.into())
}
#[derive(Clone)]
pub(super) struct Access {
    pub base: String,
    pub token: String,
    pub pass: String,
}
pub(super) enum Job {
    Check,
    Put(String, Snapshot, Option<String>),
    Read(Entry),
    SaveSettings(Settings, Option<String>),
}
pub(super) struct Done {
    pub stamp: String,
    pub index: Option<Index>,
    pub restore: Option<Snapshot>,
    pub settings: Option<Settings>,
}
impl Access {
    async fn req(
        &self,
        method: &str,
        name: &str,
        guard: &str,
        data: &[u8],
    ) -> Result<transport::Reply> {
        api::validate(&self.base)?;
        if self.token.len() > 8192 || !self.token.bytes().all(|b| b.is_ascii_graphic()) {
            return Err("Invalid storage token.".into());
        }
        let url = format!("{}/Mygent/{name}", self.base);
        let r = transport::request(&url, &self.token, method, guard, data).await?;
        match (method, r.status) {
            ("GET", 200 | 404) | ("MKCOL", 200 | 201 | 204 | 405) | ("PUT", 200 | 201 | 204) => {
                Ok(r)
            }
            (_, 412) => Err("Cloud changed during upload. Check again to reconcile.".into()),
            (_, 401 | 403) => Err("Cloud locked. Re-enter your storage token.".into()),
            _ => Err(format!("Storage returned HTTP {}.", r.status)),
        }
    }
    #[cfg(test)]
    pub async fn run(self, job: Job) -> Result<Done> {
        self.progress(job, |_| {}).await
    }
    pub async fn progress(self, job: Job, report: impl Fn(&'static str)) -> Result<Done> {
        if modern(&self.base) {
            return folder::run(self, job, report).await;
        }
        if matches!(job, Job::SaveSettings(..)) {
            return Err("Select a shared folder format for settings.".into());
        }
        if let Job::Read(e) = job {
            if !id_ok(&e.file) {
                return Err(OPEN.into());
            }
            let path = format!("{}.mgb", e.file);
            let response = self.req("GET", &path, "", &[]).await?;
            report("2/2 · Verifying archive");
            let bytes = transport::crypt(&self.pass, &path, response.body, false).await?;
            if digest(&bytes) != e.digest {
                return Err(OPEN.into());
            }
            let s: Snapshot = decode(&bytes)?;
            if !s.valid() {
                return Err(OPEN.into());
            }
            return Ok(Done {
                settings: None,
                stamp: String::new(),
                index: None,
                restore: Some(s),
            });
        }
        let r = self.req("GET", INDEX, "", &[]).await?;
        report(if matches!(job, Job::Check) {
            "2/2 · Comparing changes"
        } else {
            "2/4 · Preparing backup"
        });
        let mut stamp = digest(&r.body);
        if self.pass.is_empty() {
            return Ok(Done {
                settings: None,
                stamp,
                index: None,
                restore: None,
            });
        }
        if self.pass.chars().count() < 12 {
            return Err("Use a passphrase with at least 12 characters.".into());
        }
        let fresh = r.status == 404;
        let mut index: Index = if fresh {
            Index::new()
        } else {
            decode(&transport::crypt(&self.pass, INDEX, r.body, false).await?)?
        };
        if index.len() > 1024
            || index.iter().any(|(id, e)| {
                !id_ok(id)
                    || !id_ok(&e.file)
                    || !id_ok(&e.digest)
                    || e.title.len() > 320
                    || e.project.len() > 1024
            })
        {
            return Err(OPEN.into());
        }
        if let Job::Put(id, s, last) = job {
            if !id_ok(&id) || !s.valid() {
                return Err("Invalid backup snapshot.".into());
            }
            let packed = encode(&s)?;
            let hash = digest(&packed);
            let previous = index.get(&id);
            if previous.is_none_or(|v| v.digest != hash) {
                if let Some(entry) = previous {
                    entry.check_update(last.as_deref(), s.messages.len())?;
                } else if last.is_some() {
                    return Err("Cloud copy no longer exists. Start a separate backup.".into());
                }
                if index.len() >= 1024 && previous.is_none() {
                    return Err("Cloud index full.".into());
                }
                let guard = if fresh {
                    self.req("MKCOL", "", "", &[]).await?;
                    "*"
                } else if checked_tag(&r.etag) {
                    r.etag.as_str()
                } else {
                    return Err("Storage needs a readable strong ETag for safe updates.".into());
                };
                let file = random_id()?;
                let path = format!("{file}.mgb");
                let blob = transport::crypt(&self.pass, &path, packed, true).await?;
                report("3/4 · Sending backup");
                self.req("PUT", &path, "*", &blob).await?;
                index.insert(
                    id,
                    Entry {
                        file,
                        digest: hash,
                        project: s.project,
                        title: s
                            .messages
                            .first()
                            .map(|m| m.content.chars().take(70).collect())
                            .unwrap_or_default(),
                        turns: s.messages.len(),
                        pending: s.pending,
                    },
                );
                report("4/4 · Saving index");
                let sealed = transport::crypt(&self.pass, INDEX, encode(&index)?, true).await?;
                self.req("PUT", INDEX, guard, &sealed).await?;
                stamp = digest(&sealed)
            }
        }
        Ok(Done {
            settings: None,
            stamp,
            index: Some(index),
            restore: None,
        })
    }
}

#[cfg(test)]
#[test]
fn interrupted_checkpoint_survives_draft_recovery_and_stale_writes() {
    let entry = Entry {
        turns: 3,
        pending: true,
        digest: "last".into(),
        file: String::new(),
        project: String::new(),
        title: String::new(),
    };
    assert!(entry.check_update(Some("last"), 2).is_err());
    assert!(entry.check_update(Some("stale"), 4).is_err());
    assert!(entry.check_update(None, 4).is_err());
    assert!(entry.check_update(Some("last"), 4).is_ok());
}

#[cfg(all(test, not(target_arch = "wasm32")))]
#[test]
#[ignore = "Runs the Rune web crypto bridge with Node WebCrypto."]
fn native_web_interop() {
    use base64::{Engine, engine::general_purpose::STANDARD};
    use std::process::{Command, Stdio};
    let js = include_str!("cloud_transport.rs")
        .split_once("inline_js = r#\"")
        .unwrap()
        .1
        .split_once("\"#")
        .unwrap()
        .0;
    let script = format!(
        "{js}\n{}",
        r#"
      import {readFileSync} from "node:fs"
      const [pass,data]=JSON.parse(readFileSync(0,'utf8'))
      const raw=await cloudCrypt(pass,"object",Uint8Array.from(Buffer.from(data,'base64')),false)
      const reply=await cloudCrypt(pass,"object",raw,true)
      process.stdout.write(Buffer.from(reply).toString('base64'))
    "#
    );
    let pass = random_id().unwrap();
    let input = "текст для тесту".as_bytes().to_owned();
    let native =
        library_net::blocking(transport::crypt(&pass, "object", input.clone(), true)).unwrap();
    let mut child = Command::new("node")
        .args(["--input-type=module", "-e", &script])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    serde_json::to_writer(
        child.stdin.take().unwrap(),
        &(&pass, STANDARD.encode(native)),
    )
    .unwrap();
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());
    let web = STANDARD.decode(output.stdout).unwrap();
    assert_eq!(
        library_net::blocking(transport::crypt(&pass, "object", web.clone(), false)).unwrap(),
        input
    );
    assert!(library_net::blocking(transport::crypt(&pass, "wrong", web, false)).is_err())
}
