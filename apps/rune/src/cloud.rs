//! Explicit per-chat backups. The device store holds no cloud credentials.
use super::*;
use rune::{SecretInput, prefs::Prefs, secret_input};
#[path = "cloud_review.rs"]
mod review;
#[path = "cloud_store.rs"]
mod storage;
pub(crate) use storage::open_history;
use storage::{Access, Index, Job, Snapshot};

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Backup {
    include: Option<review::Parts>,
    target: String,
    id: String,
    prompts: Vec<String>,
    requests: Vec<Vec<usize>>,
    code: Vec<(String, String)>,
    previous: Option<String>,
    revision: u64,
    // Survives a restart so a clean launch only fetches the encrypted index,
    // not one extra GET and passphrase derivation per opted-in conversation.
    sent: Option<Mark>,
}
type Mark = (usize, usize, usize, usize, u64, String, bool);
fn mark(c: &Chat) -> Mark {
    (
        c.messages.len(),
        c.exchanges.len(),
        c.calls.len(),
        c.backup.prompts.len(),
        c.backup.revision,
        c.project.clone(),
        c.pending,
    )
}
impl Backup {
    pub fn capture(&mut self, messages: &[Message]) {
        if self.id.is_empty() || self.include.as_ref().is_some_and(|p| !p.activity) {
            return;
        }
        // Share identical instructions and history across checkpoints. Keep
        // request boundaries, including retries and repeated identical turns.
        let mut table: std::collections::HashMap<_, _> = self
            .prompts
            .iter()
            .enumerate()
            .map(|(i, v)| (v.as_str(), i))
            .collect();
        let mut new = Vec::new();
        let data: Vec<_> = messages
            .iter()
            .map(|m| format!("{}\n{}", m.role, m.content))
            .collect();
        let refs = data
            .iter()
            .map(|v| {
                *table.entry(v.as_str()).or_insert_with(|| {
                    new.push(v.clone());
                    self.prompts.len() + new.len() - 1
                })
            })
            .collect();
        self.prompts.extend(new);
        self.requests.push(refs);
        self.revision += 1;
    }
    pub(crate) fn update_saved_copy(&mut self, name: &str, old: &str, text: &str) -> bool {
        if self.id.is_empty()
            || old == text
            || self
                .include
                .as_ref()
                .is_some_and(|p| !p.files.contains(name))
        {
            return false;
        }
        let Some((_, v)) = self.code.iter_mut().find(|(n, v)| n == name && v == old) else {
            return false;
        };
        *v = text.to_owned();
        self.revision += 1;
        true
    }
}
#[derive(Default)]
pub struct Panel {
    pub open: bool,
    provider: &'static str,
    settings: Option<storage::Settings>,
    url: TextEdit,
    token: SecretInput,
    pass: SecretInput,
    access: Option<Access>,
    index: Index,
    verified: std::collections::HashSet<String>,
    preview: Option<Snapshot>,
    plan: Option<review::Plan>,
    manual: std::collections::VecDeque<Snapshot>,
    status: String,
    busy: bool,
    blocked: std::collections::HashMap<String, (Mark, String)>,
    review: bool,
    stored: String,
    stamp: String,
}
impl Panel {
    fn seen_settings(&self) -> bool {
        self.index.get(storage::SETTINGS).is_some_and(|e| {
            !e.digest.is_empty()
                && prefs().get::<(String, String)>("reviewed-settings")
                    == Some((self.stored.clone(), e.digest.clone()))
        })
    }
    fn ack_settings(&self) {
        if let Some(e) = self.index.get(storage::SETTINGS) {
            let _ = prefs().set(
                "reviewed-settings",
                &(self.stored.clone(), e.digest.clone()),
            );
        }
    }
}
fn prefs() -> Prefs {
    #[cfg(test)]
    return Prefs::memory();
    #[cfg(not(test))]
    Prefs::open("app.mygent.rune.cloud")
}
pub fn startup(handle: &AppHandle<State>) {
    let Some((base, stamp)) = prefs().get::<(String, String)>("location") else {
        return;
    };
    if !storage::valid_base(&base) {
        return;
    }
    handle.update(move |s, _| {
        s.cloud.provider = match base.as_str() {
            "google" => "google",
            "onedrive" => "onedrive",
            "dropbox" => "dropbox",
            u if u.starts_with("dav+") => "dav",
            _ => "legacy",
        };
        if matches!(s.cloud.provider, "dav" | "legacy") {
            s.cloud.url = TextEdit::new(base.trim_start_matches("dav+").to_owned());
        }
        s.cloud.stored = base.clone();
        s.cloud.stamp = stamp;
        let access = Access {
            base,
            token: String::new(),
            pass: String::new(),
        };
        #[cfg(not(target_arch = "wasm32"))]
        let access =
            if std::env::var("MYGENT_CLOUD_URL").ok().as_deref() == Some(access.base.as_str()) {
                Access {
                    token: std::env::var("MYGENT_CLOUD_TOKEN").unwrap_or_default(),
                    pass: std::env::var("MYGENT_CLOUD_PASSPHRASE").unwrap_or_default(),
                    ..access
                }
            } else {
                access
            };
        s.cloud_job(access, Job::Check, None)
    })
}

impl State {
    fn unlock_cloud(&mut self) {
        let p = &mut self.cloud;
        let url = p.url.text.trim().trim_end_matches('/');
        let base = match p.provider {
            "google" | "onedrive" | "dropbox" => p.provider.to_owned(),
            "legacy" => url.to_string(),
            _ => format!("dav+{url}"),
        };
        if !storage::valid_base(&base) {
            p.status = "Use an HTTPS folder URL without credentials, query or fragment.".into();
            return;
        }
        if p.pass
            .expose_secret(|s| s.chars().count() < 12 || s.len() > 4096)
        {
            p.status = "Use a passphrase of at least 12 characters.".into();
            return;
        }
        let access = Access {
            base,
            token: p.token.expose_secret(str::to_owned),
            pass: p.pass.expose_secret(str::to_owned),
        };
        p.token = SecretInput::default();
        p.pass = SecretInput::default();
        self.cloud_job(access, Job::Check, None)
    }
    fn cloud_job(&mut self, access: Access, job: Job, track: Option<(String, Mark)>) {
        let p = &mut self.cloud;
        if p.busy {
            return;
        }
        p.busy = true;
        let manual = match &job {
            Job::Put(id, ..) if track.is_none() => Some(id.clone()),
            _ => None,
        };
        let checking = matches!(job, Job::Check);
        let settings_write = matches!(job, Job::SaveSettings(..));
        p.status = match &job {
            Job::Check => "1/2 · Checking cloud",
            Job::Read(_) => "1/2 · Downloading",
            Job::Put(_, _, _) | Job::SaveSettings(..) => "1/4 · Checking revisions",
        }
        .into();
        let handle = self.handle.clone();
        let progress_handle = self.handle.clone();
        let progress = move |phase: &'static str| {
            progress_handle.update(move |s, _| s.cloud.status = phase.into())
        };
        let endpoint = access.base.clone();
        let credentials = if checking && !access.pass.is_empty() {
            Some(access.clone())
        } else {
            None
        };
        let finish = move |result: Result<storage::Done, String>| {
            handle.update(move |s, _| {
                let p = &mut s.cloud;
                p.busy = false;
                let mut done = match result {
                    Ok(v) => v,
                    Err(e) => {
                        p.status = e.clone();
                        if manual.is_some() {
                            p.manual.clear();
                            p.status.push_str(" · Remaining uploads cancelled.");
                        }
                        p.review = true;
                        if let Some((id, m)) = track {
                            if s.chats
                                .iter()
                                .any(|c| c.backup.id == id && c.backup.target == endpoint)
                            {
                                p.blocked.insert(id, (m, e));
                            }
                            s.backup_after_save();
                        }
                        return;
                    }
                };
                if let Some(cfg) = done.settings.take() {
                    p.settings = Some(cfg);
                    p.status = "Settings ready for review.".into();
                    s.backup_after_save();
                    return;
                }
                if let Some(snapshot) = done.restore.take() {
                    p.preview = Some(snapshot);
                    p.status = "Ready for review.".into();
                    s.backup_after_save();
                    return;
                }
                if done.index.is_none() {
                    let changed = p.stamp != done.stamp;
                    p.review = changed;
                    p.status = if changed {
                        "Cloud changed · unlock to review"
                    } else {
                        "Cloud checked · unlock for automatic backups"
                    }
                    .into();
                    return;
                }
                if let Some(auth) = credentials {
                    p.blocked.clear();
                    p.verified.clear();
                    p.access = Some(auth)
                }
                p.stored = endpoint;
                let updated = done.index.take().unwrap();
                if p.index.get(storage::SETTINGS).map(|e| &e.digest)
                    != updated.get(storage::SETTINGS).map(|e| &e.digest)
                {
                    p.settings = None
                }
                p.index = updated;
                if settings_write {
                    p.ack_settings()
                }
                if let Some(key) = manual.as_ref()
                    && let Some(e) = p.index.get(key)
                {
                    p.remember_items([(key.clone(), e.digest.clone())].into());
                }
                let reviewed = review::seen(&p.stored);
                let seen_settings = p.seen_settings();
                let uploaded = track.is_some();
                if let Some((id, m)) = track
                    && let Some(c) = s.chats.iter_mut().find(|c| c.backup.id == id)
                {
                    p.blocked.remove(&id);
                    p.verified.insert(id.clone());
                    c.backup.previous = p.index.get(&id).map(|e| e.digest.clone());
                    c.backup.sent = Some(m);
                }
                p.review = !p.blocked.is_empty()
                    || s.chats.iter().any(|c| {
                        c.backup.target == p.stored
                            && c.backup.previous.is_some()
                            && !p.index.contains_key(&c.backup.id)
                    })
                    || p.index.iter().any(|(k, e)| {
                        if reviewed.get(k) == Some(&e.digest) {
                            return false;
                        }
                        if k == storage::SETTINGS {
                            return !seen_settings;
                        }
                        !s.chats.iter().any(|c| {
                            &c.backup.id == k && c.backup.previous.as_ref() == Some(&e.digest)
                        })
                    });
                p.status = if p.review {
                    "Cloud copies available · review"
                } else if uploaded {
                    "Backup saved"
                } else {
                    "Cloud checked"
                }
                .into();
                p.stamp = done.stamp;
                if prefs()
                    .set("location", &(p.stored.clone(), p.stamp.clone()))
                    .is_err()
                {
                    p.status = "Cloud checked. Could not save startup preferences.".into()
                }
                if manual.is_some() {
                    p.status = if p.manual.is_empty() {
                        "Selected checkpoints uploaded.".into()
                    } else {
                        format!("{} uploads remaining.", p.manual.len())
                    };
                }
                if checking
                    && p.review
                    && !s.documents.dirty()
                    && !s.chats.iter().any(|c| c.pending)
                {
                    s.plan_remote(false);
                }
                if uploaded {
                    s.save()
                } else {
                    s.backup_after_save()
                }
            })
        };
        #[cfg(not(target_arch = "wasm32"))]
        std::thread::spawn(move || finish(library_net::blocking(access.progress(job, progress))));
        #[cfg(target_arch = "wasm32")]
        wasm_bindgen_futures::spawn_local(
            async move { finish(access.progress(job, progress).await) },
        );
    }
    pub fn backup_after_save(&mut self) {
        if self.cloud.busy || self.cloud.plan.is_some() || self.store.failed.get() {
            return;
        }
        let Some(access) = self.cloud.access.clone() else {
            return;
        };
        if self.next_manual(access.clone()) {
            return;
        }
        for c in &self.chats {
            if c.backup.id.is_empty() || c.backup.target != access.base {
                continue;
            }
            let m = mark(c);
            if c.backup.sent.as_ref() == Some(&m)
                || self
                    .cloud
                    .blocked
                    .get(&c.backup.id)
                    .is_some_and(|(failed, _)| failed == &m)
            {
                continue;
            }
            if c.backup
                .sent
                .as_ref()
                .is_some_and(|v| v.0 > c.messages.len())
            {
                self.cloud.blocked.insert(
                    c.backup.id.clone(),
                    (m, "Longer cloud history preserved.".into()),
                );
                continue;
            }
            let id = c.backup.id.clone();
            let mut snap = Snapshot::read(c);
            if let Some(include) = &c.backup.include {
                include.apply(&mut snap)
            }
            snap.verify_previous = !self.cloud.verified.contains(&id);
            let job = Job::Put(id.clone(), snap, c.backup.previous.clone());
            self.cloud_job(access, job, Some((id, m)));
            return;
        }
    }
    fn toggle_cloud(&mut self) {
        let b = &mut self.chats[self.active].backup;
        if b.id.is_empty() {
            let Some(access) = &self.cloud.access else {
                return;
            };
            let Ok(id) = storage::random_id() else {
                self.cloud.status = "Randomness unavailable.".into();
                return;
            };
            b.target = access.base.clone();
            b.id = if storage::modern(&access.base) {
                id[..32].to_owned()
            } else {
                id
            };
        } else {
            self.cloud.blocked.remove(&b.id);
            b.id.clear();
            b.target.clear();
            b.include = None;
            b.previous = None;
            b.sent = None;
        }
        self.save()
    }
    fn attach_code(&mut self) {
        let Some((name, text)) = self.documents.snapshot() else {
            return;
        };
        let b = &mut self.chats[self.active].backup;
        let added_name = name.clone();
        if let Some(entry) = b.code.iter_mut().find(|(n, _)| n == &name) {
            entry.1 = text
        } else if b.code.len() < 16 {
            b.code.push((name, text))
        } else {
            self.cloud.status = "Remove a source file before adding another.".into();
            return;
        }
        if let Some(include) = &mut b.include {
            include.files.insert(added_name);
        }
        b.revision += 1;
        self.save();
    }
}
pub fn entry(s: &State) -> El {
    button("backups", "Backups", false, s.dark, |s| {
        s.history = false;
        s.cloud.open = true
    })
}
pub fn notice(s: &State) -> Option<El> {
    let p = &s.cloud;
    if p.status.is_empty() {
        return None;
    }
    let title = if p.busy {
        p.status.as_str()
    } else if p.review {
        "Cloud · review"
    } else if p.access.is_none() {
        "Cloud · unlock"
    } else {
        "Cloud · saved"
    };
    Some(row().w_full().child(el().grow(1.)).child(button(
        "cloud-notice",
        title,
        false,
        s.dark,
        |s| s.cloud.open = true,
    )))
}
#[path = "cloud_ui.rs"]
mod ui;
pub use ui::panel;

#[cfg(test)]
#[test]
fn acknowledged_checkpoint_survives_restart_but_final_reply_remains_queued() {
    let mut chat = Chat::default();
    chat.pending = true;
    chat.messages.push(Message {
        role: "user".into(),
        content: "question".into(),
    });
    chat.backup.sent = Some(mark(&chat));
    let mut copy: Chat = serde_json::from_slice(&serde_json::to_vec(&chat).unwrap()).unwrap();
    assert_eq!(copy.backup.sent, Some(mark(&copy)));
    copy.pending = false;
    copy.messages.push(Message {
        role: "assistant".into(),
        content: "reply".into(),
    });
    assert_ne!(copy.backup.sent, Some(mark(&copy)));
}

#[cfg(all(test, not(target_arch = "wasm32")))]
#[path = "cloud_tests.rs"]
mod tests;
