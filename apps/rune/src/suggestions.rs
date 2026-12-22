//! Optional final prose trailers. Never treat a suggestion as a command.
use super::*;

pub const RULE: &str = "\nFor an ordinary final prose response, if a useful next step follows naturally, append one last line starting with MYGENT_NEXT and one space followed by a short plain-text request in the user's voice and language (English in English work mode). Maximum 180 characters. This is an optional draft only. Never invent consent, credentials or permissions, request a risky action, or include a command or agent mention. Omit it for exact-format requests, code-only replies, handoffs, tool proposals and structured output. If keeping roles, place the suggestion immediately before MYGENT_KEEP_ROLES.";

pub fn split(reply: &str) -> (&str, Option<&str>) {
    let Some((body, line)) = reply.trim_end().rsplit_once("\nMYGENT_NEXT ") else {
        return (reply, None);
    };
    let body = body.trim_end();
    if body.is_empty()
        || body.lines().any(|v| v.trim_start().starts_with("MYGENT_"))
        || body.matches("\x60\x60\x60").count() % 2 != 0
        || body.matches("~~~").count() % 2 != 0
    {
        return (reply, None);
    }
    let hint = line.trim();
    let valid=!hint.is_empty()&&hint.chars().count()<=180&&!hint.contains("MYGENT_")
        && !hint.contains(['@','\x60'])&&!hint.starts_with(['/','!','$','{','[','<','\\'])
        && !hint.chars().any(|c| c.is_control()||matches!(c,'\u{2028}'..='\u{202e}'|'\u{2066}'..='\u{2069}'|'\u{200b}'..='\u{200f}'|'\u{feff}'));
    (body, valid.then_some(hint))
}

fn hint(s: &State) -> Option<&str> {
    let chat = &s.chats[s.active];
    if !s.edit.text.is_empty() || chat.pending {
        return None;
    }
    chat.suggestion.as_deref()
}
fn accept(s: &mut State) {
    if hint(s).is_none() {
        return;
    }
    let text = s.chats[s.active].suggestion.take().unwrap();
    s.edit = TextEdit::new(text);
    s.edit.focused = true;
    s.save()
}
pub fn composer(s: &State) -> El {
    let t = tok::theme(s.dark);
    let next = hint(s);
    let field = text_input(&s.edit, type_::BODY)
        .spans(s.profiles.spans(&s.edit.text))
        .key(format!("input{}", s.active))
        .label("Message")
        .placeholder(next.unwrap_or("Ask Mygent anything…"), t.text_secondary)
        .color(t.text)
        .w_full()
        .min_h(54.)
        .on_edit(|s: &mut State| &mut s.edit)
        .on_submit(|s: &mut State, _| s.submit());
    let mut line = row().w_full().items_center().gap(4.).child(
        col()
            .grow(1.)
            .min_w(0.)
            .on_key_preview(|s: &mut State, e, tx| {
                if e.mods != rune::Mods::default() || tx.key_repeat() || hint(s).is_none() {
                    return false;
                }
                match e.key {
                    rune::Key::Tab => accept(s),
                    rune::Key::Escape => s.chats[s.active].suggestion = None,
                    _ => return false,
                }
                true
            })
            .child(field),
    );
    if next.is_some() {
        line = line.child(
            button("accept-suggestion", "Tab", false, s.dark, accept)
                .label("Insert suggested follow-up as a draft"),
        )
    }
    line
}
#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    #[test]
    fn ordinary_prose_only() {
        assert_eq!(
            split("Done.\nMYGENT_NEXT Continue"),
            ("Done.", Some("Continue"))
        );
        for text in [
            "/run example",
            "@person go",
            "one\u{202e}two",
            "MYGENT_TOOL {}",
        ] {
            assert_eq!(
                split(&format!("Done.\nMYGENT_NEXT {text}")),
                ("Done.", None)
            )
        }
        for text in [
            "MYGENT_NEXT demo",
            "MYGENT_TOOL {}\nMYGENT_NEXT Send",
            "\x60\x60\x60\nMYGENT_NEXT code",
        ] {
            assert_eq!(split(text), (text, None))
        }
    }
    #[test]
    fn tab_inserts_only_the_current_hint_in_an_empty_draft() {
        let mut rt = app().headless_runtime((390., 810.), rune::Env::default());
        rt.state
            .receive(0, Ok("Done.\nMYGENT_NEXT Review changes".into()));
        assert_eq!(rt.state.chats[0].messages[0].content, "Done.");
        rt.state.switch(1);
        assert!(hint(&rt.state).is_none());
        rt.state.switch(0);
        rt.state.edit = TextEdit::new("private draft");
        accept(&mut rt.state);
        assert_eq!(rt.state.edit.text, "private draft");
        rt.state.edit = TextEdit::new("");
        rt.state.edit.focused = true;
        rt.frame(0.);
        assert!(rt.find("accept-suggestion").is_some());
        rt.key(rune::KeyEvent {
            key: rune::Key::Tab,
            mods: Default::default(),
        });
        rt.frame(0.1);
        assert_eq!(rt.state.edit.text, "Review changes");
        assert!(!rt.state.chats[0].pending);
        assert!(rt.find("accept-suggestion").is_none());
        assert_eq!(rt.state.chats[0].messages.len(), 1)
    }
}
