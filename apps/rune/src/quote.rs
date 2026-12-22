//! Keep highlighted text out of prompts until the user explicitly adds it to a draft.
use super::*;

#[derive(Default)]
pub struct Quote {
    source: Option<(usize, usize, String)>,
    note: TextEdit,
    error: &'static str,
}

impl State {
    fn highlight(&mut self, chat: usize, index: usize, range: Option<std::ops::Range<usize>>) {
        if chat != self.active {
            return;
        }
        let Some(m) = self.chats[chat]
            .messages
            .get(index)
            .filter(|m| m.role == "assistant")
        else {
            return;
        };
        let Some(part) = m.content.get(range.unwrap_or(0..m.content.len())) else {
            return;
        };
        if part.trim().is_empty() {
            return;
        }
        if !self.quote.note.text.trim().is_empty() {
            self.quote.error = "Add or cancel the current comment before choosing another quote.";
            return;
        }
        self.quote.source = Some((chat, index, part.to_owned()));
        self.quote.error = "";
    }

    fn include_quote(&mut self, side: bool, tx: &mut rune::Tx) {
        let Some((chat, index, part)) = &self.quote.source else {
            return;
        };
        if *chat != self.active
            || !self.chats[*chat]
                .messages
                .get(*index)
                .is_some_and(|m| m.role == "assistant" && m.content.contains(part))
        {
            self.quote = Quote::default();
            return;
        }
        let mut text = if side {
            String::new()
        } else {
            self.edit.text.clone()
        };
        if !text.is_empty() {
            text.push_str("\n\n")
        }
        text.push_str(&format!(
            "Quoted assistant reply {} (reference only)\n> ",
            index / 2 + 1
        ));
        text.push_str(&part.replace('\n', "\n> "));
        text.push_str("\n\n");
        text.push_str(self.quote.note.text.trim());
        if text.len() > 320_000 {
            self.quote.error = "Choose a smaller excerpt or shorten the draft.";
            return;
        }
        tx.clear_text_selection();
        self.quote = Quote::default();
        if side {
            let project = self.chats[self.active].project.clone();
            self.switch(self.chats.len());
            self.chats[self.active].project = project;
            self.load_fields();
        }
        self.edit = TextEdit::new(text);
        self.edit.set_caret(self.edit.text.len());
        self.save();
        tx.focus(format!("input{}", self.active), false)
    }
}

pub fn message(s: &State, index: usize, m: &Message) -> El {
    let text = text(m.content.clone())
        .w_full()
        .wrap()
        .font(type_::BODY)
        .color(tok::theme(s.dark).text);
    if m.role != "assistant" {
        return text.spans(s.profiles.spans(&m.content));
    }
    let chat = s.active;
    let key = format!("reply-{chat}-{index}");
    col()
        .w_full()
        .gap(5.)
        .selection_group(true)
        .child(text.key(key.clone()).selectable(true))
        .on_selection_change(move |s: &mut State, change, _| {
            if change.dragging() {
                return;
            }
            let Some(selection) = change.selection().filter(|v| !v.truncated()) else {
                return;
            };
            let Some(part) = selection
                .texts()
                .iter()
                .find(|v| v.key() == Some(key.as_str()) && v.is_selected())
            else {
                return;
            };
            s.highlight(chat, index, Some(part.range()))
        })
        .child(button(
            &format!("quote-whole-{index}"),
            "Quote reply",
            false,
            s.dark,
            move |s| s.highlight(chat, index, None),
        ))
}

pub fn panel(s: &State) -> Option<El> {
    let (chat, index, excerpt) = s.quote.source.as_ref()?;
    if s.active != *chat {
        return None;
    }
    let t = tok::theme(s.dark);
    let mut preview: String = excerpt
        .chars()
        .take(72)
        .map(|c| if c.is_whitespace() { ' ' } else { c })
        .collect();
    if excerpt.chars().nth(72).is_some() {
        preview.push('…')
    }
    let mut body = col()
        .w_full()
        .padding(10.)
        .radius(12.)
        .fill(t.card)
        .gap(5.)
        .child(
            row()
                .w_full()
                .items_center()
                .gap(6.)
                .child(
                    text(format!("Reply {} · {preview}", index / 2 + 1))
                        .grow(1.)
                        .min_w(0.)
                        .wrap()
                        .font(type_::LABEL)
                        .color(t.text_secondary),
                )
                .child(
                    button("quote-cancel", "Cancel", false, s.dark, |_| {}).on_press(
                        |s: &mut State, tx: &mut rune::Tx| {
                            s.quote = Quote::default();
                            tx.clear_text_selection();
                        },
                    ),
                ),
        )
        .child(
            text_input(&s.quote.note, type_::BODY)
                .key("quote-note")
                .label("Comment")
                .placeholder("Add an optional comment…", t.text_secondary)
                .color(t.text)
                .min_h(36.)
                .w_full()
                .on_edit(|s: &mut State| &mut s.quote.note)
                .on_submit(|s: &mut State, tx| s.include_quote(false, tx)),
        )
        .child(
            row()
                .gap(6.)
                .child(
                    button("quote-add", "Add to chat", true, s.dark, |_| {})
                        .on_press(|s: &mut State, tx: &mut rune::Tx| s.include_quote(false, tx)),
                )
                .child(
                    button("quote-side", "Ask in side chat", false, s.dark, |_| {})
                        .on_press(|s: &mut State, tx: &mut rune::Tx| s.include_quote(true, tx)),
                ),
        );
    if !s.quote.error.is_empty() {
        body = body.child(
            text(s.quote.error)
                .font(type_::LABEL)
                .wrap()
                .color(t.text_secondary),
        )
    }
    Some(body)
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    #[test]
    fn real_selection_creates_an_editable_draft_without_sending() {
        let mut rt = app().headless_runtime((390., 850.), rune::Env::default());
        rt.state.chats[0].messages = vec![
            Message {
                role: "user".into(),
                content: "Question".into(),
            },
            Message {
                role: "assistant".into(),
                content: "A Приклад\nрядок ✨ B".into(),
            },
        ];
        rt.state.edit = TextEdit::new("Before");
        rt.frame(0.);
        rt.update(|_, tx| tx.select_text("reply-0-1", 2..2 + "Приклад\nрядок ✨".len()));
        for _ in 0..3 {
            rt.frame(0.016);
        }
        assert_eq!(
            rt.state.quote.source.as_ref().unwrap().2,
            "Приклад\nрядок ✨"
        );
        assert!(rt.find("quote-note").is_some());
        assert_eq!(rt.state.edit.text, "Before");
        rt.state.quote.note = TextEdit::new("Explain");
        rt.frame(0.016);
        let [left, top, w, h] = rt
            .elements()
            .into_iter()
            .find(|e| e.key.as_deref() == Some("quote-add"))
            .unwrap()
            .rect;
        let (x, y) = (left + w / 2., top + h / 2.);
        rt.pointer_move(x, y);
        rt.pointer_down(x, y);
        rt.frame(0.016);
        rt.pointer_up(x, y);
        rt.frame(0.016);
        let s = &mut rt.state;
        assert_eq!(s.chats[0].messages.len(), 2);
        assert!(!s.chats[0].pending);
        assert_eq!(
            s.edit.text,
            "Before\n\nQuoted assistant reply 1 (reference only)\n> Приклад\n> рядок ✨\n\nExplain"
        );
        assert_eq!(s.store.restore().chats[0].draft, s.edit.text);
        assert!(s.quote.source.is_none());
    }
    #[test]
    fn side_chat_preserves_source_draft_and_blocks_stale_or_user_quotes() {
        let mut rt = app().headless_runtime((1000., 800.), rune::Env::default());
        let s = &mut rt.state;
        s.chats[0].messages = vec![
            Message {
                role: "user".into(),
                content: "Unrelated".into(),
            },
            Message {
                role: "assistant".into(),
                content: "Quote me".into(),
            },
        ];
        s.edit = TextEdit::new("Original draft");
        s.highlight(0, 0, None);
        assert!(s.quote.source.is_none());
        s.highlight(0, 1, None);
        rt.update(|s, tx| s.include_quote(true, tx));
        let s = &mut rt.state;
        assert_eq!(s.active, 1);
        assert!(s.chats[1].messages.is_empty());
        assert_eq!(s.chats[0].draft, "Original draft");
        assert!(
            s.edit.text.contains("> Quote me")
                && !s.edit.text.contains("Original")
                && !s.edit.text.contains("Unrelated")
        );
        s.highlight(0, 1, None);
        assert!(s.quote.source.is_none());
    }
}
