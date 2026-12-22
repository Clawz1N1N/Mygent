//! Selective transfer of independent, encrypted snapshots. A bulk upload
//! never edits the destination of ongoing automatic backups.
use super::*;
use std::collections::{BTreeMap, HashSet};
use storage::Entry;

#[derive(Default, Clone, Serialize, Deserialize)]
pub(super) struct Parts {
    pub transcript: bool,
    pub activity: bool,
    pub files: HashSet<String>,
}
impl Parts {
    fn count(&self) -> usize {
        usize::from(self.transcript) + usize::from(self.activity) + self.files.len()
    }
    pub(super) fn apply(&self, s: &mut Snapshot) {
        if !self.transcript {
            s.messages.clear();
            s.pending = false
        }
        if !self.activity {
            s.prompts.clear();
            s.requests.clear();
            s.exchanges.clear();
            s.calls.clear()
        }
        s.code.retain(|(name, _)| self.files.contains(name));
    }
}
#[derive(Clone, Copy, PartialEq)]
pub(super) enum Direction {
    Upload,
    Restore,
    Automatic,
}

struct Item {
    id: String,
    revision: String,
    source: Snapshot,
    parts: Parts,
    auto: bool,
}
impl Item {
    fn has_history(&self) -> bool {
        self.auto || !self.source.messages.is_empty()
    }
    fn has_activity(&self) -> bool {
        self.auto
            || !self.source.prompts.is_empty()
            || !self.source.exchanges.is_empty()
            || !self.source.requests.is_empty()
            || !self.source.calls.is_empty()
    }
    fn size(&self) -> usize {
        usize::from(self.has_history()) + usize::from(self.has_activity()) + self.source.code.len()
    }
    fn mark(&mut self, v: bool) {
        self.parts = Parts::default();
        if v {
            self.parts.transcript = self.has_history();
            self.parts.activity = self.has_activity();
            self.parts
                .files
                .extend(self.source.code.iter().map(|v| v.0.clone()))
        }
    }
    fn title(&self) -> String {
        self.source
            .messages
            .first()
            .map(|m| {
                m.content
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
                    .chars()
                    .take(38)
                    .collect()
            })
            .filter(|s: &String| !s.is_empty())
            .unwrap_or_else(|| "Project data".into())
    }
}
pub(super) struct Plan {
    direction: Direction,
    rows: Vec<Item>,
    merge: HashSet<String>,
    notice: String,
}
impl Plan {
    pub(super) fn new(direction: Direction) -> Self {
        Self {
            direction,
            rows: vec![],
            merge: HashSet::new(),
            notice: String::new(),
        }
    }
    pub(super) fn add(&mut self, id: String, revision: String, source: Snapshot) {
        let auto = self.direction == Direction::Automatic;
        let mut row = Item {
            id,
            revision,
            source,
            parts: Parts::default(),
            auto,
        };
        if auto {
            row.mark(true)
        }
        if row.size() > 0 {
            self.rows.push(row)
        }
    }
    fn mark(&mut self, project: Option<&str>, v: bool) {
        for row in &mut self.rows {
            if project.is_none_or(|k| k == row.source.project) {
                row.mark(v)
            }
        }
    }
    fn groups(&self) -> BTreeMap<String, Vec<usize>> {
        let mut groups = BTreeMap::new();
        for (i, row) in self.rows.iter().enumerate() {
            groups
                .entry(row.source.project.clone())
                .or_insert_with(Vec::new)
                .push(i)
        }
        groups
    }
}

type Seen = BTreeMap<String, String>;
pub(super) fn seen(base: &str) -> Seen {
    prefs()
        .get::<(String, Seen)>("checkpoint-selection")
        .filter(|v| v.0 == base)
        .map(|v| v.1)
        .unwrap_or_default()
}
impl Panel {
    pub(super) fn remember_items(&self, changes: Seen) {
        let mut known = seen(&self.stored);
        known.retain(|id, _| self.index.contains_key(id));
        known.extend(changes.into_iter().filter(|(_, v)| !v.is_empty()));
        let _ = prefs().set("checkpoint-selection", &(self.stored.clone(), known));
    }
}
fn changed(index: &Index, chats: &[Chat], base: &str, all: bool) -> Vec<(String, Entry)> {
    let known = seen(base);
    index
        .iter()
        .filter(|(id, e)| {
            id.as_str() != storage::SETTINGS
                && (all
                    || known.get(*id) != Some(&e.digest)
                        && !chats.iter().any(|c| {
                            c.backup.target == base
                                && c.backup.id == **id
                                && c.backup.previous.as_ref() == Some(&e.digest)
                        }))
        })
        .map(|(id, e)| (id.clone(), e.clone()))
        .collect()
}
async fn read_plan(a: Access, items: Vec<(String, Entry)>) -> Result<Plan, String> {
    let mut plan = Plan::new(Direction::Restore);
    let mut bytes = 0;
    let mut skipped = 0;
    for (id, e) in items {
        let revision = e.digest.clone();
        let r = a.clone().progress(Job::Read(e), |_| {}).await;
        match r {
            Ok(done) => {
                if let Some(snapshot) = done.restore {
                    bytes += serde_json::to_vec(&snapshot)
                        .map_err(|_| "Invalid checkpoint")?
                        .len();
                    if bytes > 32 * 1024 * 1024 {
                        plan.notice =
                            "Preview limit reached. Review the remaining copies individually."
                                .into();
                        break;
                    }
                    plan.add(id, revision, snapshot)
                }
            }
            Err(err) if err.contains("throttled") || err.contains("HTTP") => return Err(err),
            Err(_) => skipped += 1,
        }
    }
    if skipped > 0 {
        plan.notice = format!(
            "{skipped} copies could not be opened. Check the passphrase and supported format."
        )
    }
    Ok(plan)
}
impl State {
    pub(super) fn plan_local(&mut self, auto: bool) {
        if self.cloud.busy || self.cloud.access.is_none() {
            return;
        }
        let mut plan = Plan::new(if auto {
            Direction::Automatic
        } else {
            Direction::Upload
        });
        for (i, c) in self.chats.iter().enumerate() {
            if !auto || i == self.active {
                plan.add(String::new(), String::new(), Snapshot::read(c))
            }
        }
        self.cloud.plan = Some(plan);
    }
    pub(super) fn plan_remote(&mut self, all: bool) {
        let Some(a) = self.cloud.access.clone() else {
            return;
        };
        if self.cloud.busy || self.cloud.plan.is_some() {
            return;
        }
        let list = changed(&self.cloud.index, &self.chats, &a.base, all);
        if list.is_empty() {
            self.cloud.status = "No matching checkpoints.".into();
            return;
        }
        self.cloud.busy = true;
        self.cloud.open = true;
        self.cloud.status = format!("Reviewing {} encrypted checkpoints…", list.len());
        let handle = self.handle.clone();
        let finish = move |result: Result<Plan, String>| {
            handle.update(move |s, _| {
                s.cloud.busy = false;
                match result {
                    Ok(_) if !s.cloud.open => {
                        s.cloud.status =
                            "Review postponed. Open Restore changes to continue.".into();
                        s.backup_after_save()
                    }
                    Ok(plan) => {
                        s.cloud.status = "Review selected changes".into();
                        s.cloud.plan = Some(plan)
                    }
                    Err(e) => {
                        s.cloud.status = e;
                        s.backup_after_save()
                    }
                }
            })
        };
        #[cfg(not(target_arch = "wasm32"))]
        std::thread::spawn(move || finish(library_net::blocking(read_plan(a, list))));
        #[cfg(target_arch = "wasm32")]
        wasm_bindgen_futures::spawn_local(async move { finish(read_plan(a, list).await) });
    }
    fn apply_plan(&mut self) {
        if self.cloud.busy || self.cloud.access.is_none() {
            return;
        }
        let Some(mut plan) = self.cloud.plan.take() else {
            return;
        };
        if self.documents.dirty() && plan.direction == Direction::Restore {
            plan.notice = "Finish editing before importing.".into();
            self.cloud.plan = Some(plan);
            return;
        }
        if plan.direction == Direction::Automatic {
            if let Some(row) = plan.rows.pop()
                && row.parts.count() > 0
            {
                self.chats[self.active].backup.include = Some(row.parts);
                self.toggle_cloud()
            }
            return;
        }
        let mut imported = 0;
        let mut known = Seen::new();
        for mut row in plan.rows {
            if row.parts.count() == 0 {
                continue;
            }
            let complete = row.parts.count() == row.size();
            row.parts.apply(&mut row.source);
            if plan.direction == Direction::Restore {
                let name = &row.source.project;
                if !name.is_empty()
                    && !plan.merge.contains(name)
                    && self.chats[..self.chats.len() - imported]
                        .iter()
                        .any(|c| &c.project == name)
                {
                    row.source.project = format!("{name} · restored")
                }
                self.chats.push(row.source.restore());
                imported += 1;
                if complete
                    || !self
                        .chats
                        .iter()
                        .any(|c| c.backup.id == row.id && c.backup.target == self.cloud.stored)
                {
                    known.insert(row.id, row.revision);
                }
            } else {
                self.cloud.manual.push_back(row.source)
            }
        }
        if imported > 0 {
            self.save();
            if !self.store.failed.get() {
                self.cloud.remember_items(known);
                self.cloud.status = format!("Imported {imported} separate copies.")
            } else {
                self.cloud.status =
                    "Could not persist the imported chats. Cloud originals preserved.".into()
            }
        }
        self.backup_after_save()
    }
    pub(super) fn next_manual(&mut self, a: Access) -> bool {
        let Some(snapshot) = self.cloud.manual.pop_front() else {
            return false;
        };
        let Ok(mut id) = storage::random_id() else {
            self.cloud.status = "Randomness unavailable.".into();
            self.cloud.manual.clear();
            return true;
        };
        if storage::modern(&a.base) {
            id.truncate(32)
        }
        self.cloud_job(a, Job::Put(id, snapshot, None), None);
        true
    }
}
fn mark(n: usize, total: usize) -> &'static str {
    if n == 0 {
        "☐"
    } else if n == total {
        "☑"
    } else {
        "◩"
    }
}
pub(super) fn panel(s: &State, plan: &Plan) -> El {
    let dark = s.dark;
    let t = tok::theme(dark);
    let label = |v: &str| text(v.to_owned()).wrap().color(t.text);
    let restore = plan.direction == Direction::Restore;
    let (heading, submit, tip) = match plan.direction {
        Direction::Upload => (
            "Back up projects",
            "Upload selected",
            "Each checkpoint becomes a new encrypted copy.",
        ),
        Direction::Automatic => (
            "Automatic backup",
            "Enable backup",
            "This selection includes future updates to the selected paths.",
        ),
        Direction::Restore => (
            "Restore from cloud",
            "Restore selected",
            "Chats and files are imported as inactive copies.",
        ),
    };
    let mut body = col()
        .w_full()
        .gap(8.)
        .child(label(tip))
        .child(label(
            "Activity records can contain messages, prompts and file contents.",
        ))
        .child(label(&plan.notice));
    for (g, (project, indices)) in plan.groups().into_iter().enumerate() {
        let total: usize = indices.iter().map(|&i| plan.rows[i].size()).sum();
        let n: usize = indices.iter().map(|&i| plan.rows[i].parts.count()).sum();
        let name = if project.is_empty() {
            "Unfiled chats"
        } else {
            &project
        };
        let group = project.clone();
        let mut card = col()
            .w_full()
            .padding(12.)
            .fill(t.card)
            .radius(14.)
            .gap(5.)
            .child(label(name))
            .child(button(
                &format!("group-{g}"),
                &format!("{} Project · {n}/{total}", mark(n, total)),
                n > 0,
                dark,
                move |s| {
                    if let Some(p) = &mut s.cloud.plan {
                        p.mark(Some(&group), n != total)
                    }
                },
            ));
        if restore && !project.is_empty() {
            if s.chats.iter().any(|c| c.project == project) {
                let merged = plan.merge.contains(&project);
                card = card.child(button(
                    &format!("merge-{g}"),
                    if merged {
                        "☑ Add to existing project"
                    } else {
                        "☐ Add to existing project"
                    },
                    merged,
                    dark,
                    move |s| {
                        if let Some(p) = &mut s.cloud.plan {
                            if merged {
                                p.merge.remove(&project);
                            } else {
                                p.merge.insert(project.clone());
                            }
                        }
                    },
                ))
            } else {
                card = card.child(label("New project"))
            }
        }
        for i in indices {
            let row = &plan.rows[i];
            let n = row.parts.count();
            card = card.child(label(&row.title())).child(button(
                &format!("pick-{i}"),
                &format!("{} Checkpoint · {n}/{}", mark(n, row.size()), row.size()),
                n > 0,
                dark,
                move |s| {
                    if let Some(p) = &mut s.cloud.plan {
                        let r = &mut p.rows[i];
                        r.mark(r.parts.count() != r.size())
                    }
                },
            ));
            if row.has_history() {
                let on = row.parts.transcript;
                card = card.child(button(
                    &format!("messages-{i}"),
                    &format!(
                        "{} Messages · {}",
                        mark(on as usize, 1),
                        row.source.messages.len()
                    ),
                    on,
                    dark,
                    move |s| {
                        if let Some(p) = &mut s.cloud.plan {
                            p.rows[i].parts.transcript ^= true
                        }
                    },
                ))
            }
            if row.has_activity() {
                let on = row.parts.activity;
                card = card.child(button(
                    &format!("activity-{i}"),
                    &format!("{} Prompts and activity", mark(on as usize, 1)),
                    on,
                    dark,
                    move |s| {
                        if let Some(p) = &mut s.cloud.plan {
                            p.rows[i].parts.activity ^= true
                        }
                    },
                ))
            }
            for (j, (path, code)) in row.source.code.iter().enumerate() {
                let on = row.parts.files.contains(path);
                let file = path.clone();
                card = card
                    .child(label(&format!("{path} · {} bytes", code.len())))
                    .child(button(
                        &format!("file-{i}-{j}"),
                        if on {
                            "☑ Include file"
                        } else {
                            "☐ Include file"
                        },
                        on,
                        dark,
                        move |s| {
                            if let Some(p) = &mut s.cloud.plan {
                                if on {
                                    p.rows[i].parts.files.remove(&file);
                                } else {
                                    p.rows[i].parts.files.insert(file.clone());
                                }
                            }
                        },
                    ))
            }
        }
        body = body.child(card)
    }
    let count: usize = plan.rows.iter().map(|r| r.parts.count()).sum();
    let mut root = col()
        .grow(1.)
        .min_w(0.)
        .h_full()
        .padding(14.)
        .gap(10.)
        .child(label(heading))
        .child(
            row()
                .gap(6.)
                .child(button("cancel-plan", "Cancel", false, dark, |s| {
                    s.cloud.plan = None;
                    s.backup_after_save()
                }))
                .child(button("pick-all", "Select all", false, dark, |s| {
                    if let Some(p) = &mut s.cloud.plan {
                        p.mark(None, true)
                    }
                }))
                .child(button("clear-all", "Clear", false, dark, |s| {
                    if let Some(p) = &mut s.cloud.plan {
                        p.mark(None, false)
                    }
                })),
        )
        .child(
            col()
                .min_h(0.)
                .grow(1.)
                .scroll(ScrollSpec::default())
                .child(body),
        );
    if count > 0 {
        root = root.child(button(
            "apply-plan",
            &format!("{submit} · {count}"),
            true,
            dark,
            State::apply_plan,
        ))
    } else {
        root = root.child(label("Choose at least one item."))
    }
    root
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;

    fn sample(project: &str) -> Snapshot {
        let mut chat = Chat::default();
        chat.project = project.into();
        chat.pending = true;
        chat.messages.push(Message {
            role: "user".into(),
            content: "excluded history".into(),
        });
        chat.backup.prompts.push("excluded system prompt".into());
        chat.backup.requests.push(vec![0]);
        chat.backup.code = vec![
            ("src/main.rs".into(), "selected".into()),
            ("other".into(), "excluded file".into()),
        ];
        Snapshot::read(&chat)
    }

    #[test]
    fn selecting_one_project_preserves_other_choices_and_filters_sensitive_payloads() {
        let mut p = Plan::new(Direction::Restore);
        for project in ["a", "a", "b"] {
            p.add(String::new(), String::new(), sample(project))
        }
        assert_eq!(p.groups()["a"], vec![0, 1]);
        p.rows[2].parts.activity = true;
        p.mark(Some("a"), true);
        assert_eq!(
            p.rows.iter().map(|r| r.parts.count()).collect::<Vec<_>>(),
            vec![4, 4, 1]
        );
        p.mark(Some("a"), false);
        assert!(p.rows[2].parts.activity);
        let row = &mut p.rows[0];
        row.parts.files.insert("src/main.rs".into());
        row.parts.apply(&mut row.source);
        assert!(
            !serde_json::to_string(&row.source)
                .unwrap()
                .contains("excluded")
        );
        let copy = p.rows.remove(0).source.restore();
        assert!(
            copy.messages.is_empty() && copy.draft.is_empty() && copy.backup.requests.is_empty()
        );
        assert_eq!(
            copy.backup.code,
            vec![("src/main.rs".into(), "selected".into())]
        );
    }

    #[test]
    fn excluded_parts_do_not_accumulate_in_automatic_backup() {
        let mut b = Backup {
            id: "local".into(),
            include: Some(Parts::default()),
            code: vec![("file".into(), "old".into())],
            ..Default::default()
        };
        b.capture(&[Message {
            role: "system".into(),
            content: "private".into(),
        }]);
        assert!(b.prompts.is_empty() && b.requests.is_empty());
        assert!(!b.update_saved_copy("file", "old", "private"));
        assert_eq!(b.revision, 0);
        b.include.as_mut().unwrap().files.insert("file".into());
        assert!(b.update_saved_copy("file", "old", "public"));
    }

    #[test]
    fn narrow_screen_shows_project_and_child_controls_in_both_directions() {
        for (i, dir) in [Direction::Upload, Direction::Restore, Direction::Automatic]
            .into_iter()
            .enumerate()
        {
            let mut rt = app().headless_runtime((375., 812.), rune::Env::default());
            rt.state.cloud.access = Some(Access {
                base: "google".into(),
                token: String::new(),
                pass: String::new(),
            });
            rt.state.cloud.open = true;
            rt.state.chats[0].project = "a".into();
            let mut plan = Plan::new(dir);
            plan.add(String::new(), String::new(), sample("a"));
            plan.mark(None, true);
            rt.state.cloud.plan = Some(plan);
            rt.frame(i as f64);
            for id in [
                "group-0",
                "messages-0",
                "activity-0",
                "file-0-0",
                "apply-plan",
            ] {
                assert!(rt.find(id).is_some(), "{id}");
            }
            assert_eq!(rt.find("merge-0").is_some(), dir == Direction::Restore);
        }
    }
}
