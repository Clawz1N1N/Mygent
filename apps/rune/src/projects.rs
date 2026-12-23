//! Project names are existing memory/sync scopes. Never reorder the chat store:
// in-flight callbacks and draft persistence refer to its original indices.
use super::*;
use std::collections::{HashMap, HashSet};

#[derive(Default)]
pub(super) struct Navigation {
    folded: HashSet<String>,
    creating: bool,
    name: TextEdit,
    pub tools: bool,
}

fn groups<'a>(chats: &'a [Chat], search: &str) -> Vec<(&'a str, Vec<usize>)> {
    let mut index = HashMap::new();
    let mut groups: Vec<(&str, Vec<usize>)> = vec![];
    for (i, c) in chats.iter().enumerate().rev() {
        let name = c.project.as_str();
        if !search.is_empty()
            && !name.to_lowercase().contains(search)
            && !c
                .messages
                .iter()
                .any(|m| m.content.to_lowercase().contains(search))
            && !c.draft.to_lowercase().contains(search)
        {
            continue;
        }
        let slot = *index.entry(name).or_insert_with(|| {
            groups.push((name, vec![]));
            groups.len() - 1
        });
        groups[slot].1.push(i);
    }
    groups.sort_by_key(|(name, _)| name.is_empty());
    groups
}
fn valid(name: &str) -> bool {
    !name.is_empty() && name.len() <= 128 && !name.contains(char::is_control)
}
impl State {
    fn add_project_chat(&mut self, name: &str) {
        let name = name.trim();
        if !valid(name) {
            return;
        }
        self.nav.folded.remove(name);
        self.nav.creating = false;
        self.nav.name = TextEdit::default();
        let i = self.chats.len();
        self.chats.push(Chat {
            project: name.to_owned(),
            ..Default::default()
        });
        self.switch(i);
    }
}
fn chat_row(s: &State, i: usize, deletes: bool) -> El {
    let t = tok::theme(s.dark);
    let c = &s.chats[i];
    let title = c
        .messages
        .first()
        .map_or(
            if c.draft.is_empty() {
                "New chat"
            } else {
                "Draft"
            },
            |m| m.content.as_str(),
        )
        .chars()
        .take(20)
        .map(|c| if c.is_whitespace() { ' ' } else { c })
        .collect::<String>();
    let entry = button(&format!("tab{i}"), &title, false, s.dark, move |s| {
        s.switch(i)
    })
    .fill(if i == s.active { t.control_off } else { t.card })
    .grow(1.)
    .min_w(0.);
    let mut line = row().w_full().gap(3.).child(entry);
    if deletes {
        let ask = s.confirm_delete == Some(i);
        line = line.child(button(
            &format!("remove{i}"),
            if ask { "Delete" } else { "×" },
            ask,
            s.dark,
            move |s| {
                if s.confirm_delete == Some(i) {
                    s.delete_chat(i)
                } else {
                    s.confirm_delete = Some(i)
                }
            },
        ));
    }
    line
}
pub(super) fn history(s: &State, search: &str) -> El {
    let t = tok::theme(s.dark);
    let mut list = col().w_full().gap(5.).child(button(
        "new-project",
        if s.nav.creating {
            "Cancel"
        } else {
            "+   New project"
        },
        false,
        s.dark,
        |s| {
            s.nav.creating ^= true;
            s.confirm_delete = None;
        },
    ));
    if s.nav.creating {
        let name = s.nav.name.text.trim();
        list = list.child(
            text_input(&s.nav.name, type_::BODY)
                .key("new-project-name")
                .label("Project name")
                .placeholder("Project name", t.text_secondary)
                .h(36.)
                .w_full()
                .color(t.text)
                .on_edit(|s: &mut State| &mut s.nav.name),
        );
        if valid(name) {
            let exists = s.chats.iter().any(|c| c.project == name);
            list = list.child(button(
                "create-project",
                if exists {
                    "Add to existing project"
                } else {
                    "Create with new chat"
                },
                true,
                s.dark,
                |s| {
                    let name = s.nav.name.text.clone();
                    s.add_project_chat(&name)
                },
            ))
        } else if !name.is_empty() {
            list = list.child(
                text("Use a single line up to 128 bytes.")
                    .wrap()
                    .color(t.text_secondary),
            );
        }
    }
    let deletes = !s.chats.iter().any(|c| c.pending);
    for (name, indices) in groups(&s.chats, search) {
        if !name.is_empty() {
            let folded = search.is_empty() && s.nav.folded.contains(name);
            let first = indices[0];
            let label = format!(
                "{} {} · {}",
                if folded { "›" } else { "⌄" },
                name.chars().take(14).collect::<String>(),
                indices.len()
            );
            let key = name.to_owned();
            let create = key.clone();
            let mut header = row().items_center().gap(3.).w_full();
            if search.is_empty() {
                header = header.child(
                    button(&format!("group-{first}"), &label, false, s.dark, move |s| {
                        if !s.nav.folded.remove(&key) {
                            s.nav.folded.insert(key.clone());
                        }
                        s.confirm_delete = None;
                    })
                    .min_w(0.)
                    .grow(1.),
                );
            } else {
                header = header.child(
                    text(name.to_owned())
                        .wrap()
                        .color(t.text)
                        .min_w(0.)
                        .grow(1.),
                )
            }
            if valid(name) && name.trim() == name {
                header = header.child(button(
                    &format!("in-project-{first}"),
                    "+",
                    false,
                    s.dark,
                    move |s| s.add_project_chat(&create),
                ));
            }
            list = list.child(header);
            if folded {
                continue;
            }
        } else {
            list = list.child(text("Chats").font(type_::LABEL).color(t.text_secondary))
        }
        for i in indices {
            list = list.child(chat_row(s, i, deletes))
        }
    }
    col()
        .key("history")
        .grow(1.)
        .min_h(0.)
        .scroll(ScrollSpec::default())
        .child(list)
}

pub(super) fn tools(s: &State) -> El {
    let c = &s.chats[s.active];
    let t = tok::theme(s.dark);
    let mut menu = col()
        .gap(5.)
        .w_full()
        .padding(8.)
        .radius(12.)
        .fill(t.card)
        .child(
            row()
                .gap(4.)
                .child(button("mention-agent", "Agents", false, s.dark, |s| {
                    s.nav.tools = false;
                    s.open_profiles()
                }))
                .child(button("attach-files", "Files", false, s.dark, |s| {
                    s.nav.tools = false;
                    s.documents.open = true
                }))
                .child(button(
                    "chat-plugins",
                    "Plugins & MCP",
                    false,
                    s.dark,
                    |s| {
                        s.nav.tools = false;
                        s.library.open = true
                    },
                )),
        );
    if !c.pending {
        #[cfg(target_arch = "wasm32")]
        {
            menu = menu.child(voice::panel(s));
        }
        menu=menu.child(button("compact-chat",if c.compact_history{"Compact context · on"}else{"Compact context · off"},c.compact_history,s.dark,|s|{
            let chat=&mut s.chats[s.active];
            if !chat.pending{chat.compact_history^=true;s.save()}
        })).child(text("Keep the opening exchange and two latest turns within the model window. Full history stays here.").font(type_::LABEL).wrap().color(t.text_secondary));
    }
    menu
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reversible_compaction_keeps_roles_and_current_request() {
        let mut c = Chat::default();
        for n in 0..6 {
            for role in ["user", "assistant"] {
                c.messages.push(Message {
                    role: role.into(),
                    content: format!("{role}-{n}"),
                })
            }
        }
        c.messages.push(Message {
            role: "user".into(),
            content: "next".into(),
        });
        c.compact_history = true;
        let result = session::context(&c, 1_000_000).unwrap();
        let texts: Vec<_> = result[1..].iter().map(|m| m.content.as_str()).collect();
        assert_eq!(
            texts,
            [
                "user-0",
                "assistant-0",
                "user-4",
                "assistant-4",
                "user-5",
                "assistant-5",
                "next"
            ]
        );
        assert_eq!(result[1].role, "user");
        assert_eq!(result[2].role, "assistant");
        c.compact_history = false;
        assert_eq!(session::context(&c, 1_000_000).unwrap().len(), 14);
    }
    #[test]
    fn groups_do_not_reorder_active_jobs_or_capture_private_context() {
        let mut rt = app().headless_runtime((390., 840.), rune::Env::default());
        let s = &mut rt.state;
        s.edit = TextEdit::new("private");
        s.chats[0].pending = true;
        s.add_project_chat(" Desk ");
        s.edit = TextEdit::new("first draft");
        s.add_project_chat("Other");
        s.add_project_chat("Desk");
        assert_eq!(s.project.text, "Desk");
        assert_eq!(s.active, 3);
        assert!(s.edit.text.is_empty() && s.chats[3].messages.is_empty());
        assert_eq!(s.chats[0].draft, "private");
        assert!(s.chats[0].pending);
        assert_eq!(
            groups(&s.chats, ""),
            vec![("Desk", vec![3, 1]), ("Other", vec![2]), ("", vec![0])]
        );
        assert_eq!(groups(&s.chats, "first"), vec![("Desk", vec![1])]);
        s.add_project_chat("bad\nname");
        assert_eq!(s.chats.len(), 4);
        s.nav.tools = true;
        rt.frame(0.);
        assert!(rt.find("compact-chat").is_some());
        assert!(rt.find("mention-agent").is_some());
        rt.state.history = true;
        rt.state.nav.folded.insert("Desk".into());
        rt.invalidate();
        rt.frame(0.);
        assert!(rt.find("tab1").is_none());
        assert!(rt.find("group-3").is_some());
        rt.state.query = TextEdit::new("desk");
        rt.invalidate();
        rt.frame(0.1);
        assert!(rt.find("tab1").is_some());
        assert!(rt.find("tab2").is_none());
    }
}
