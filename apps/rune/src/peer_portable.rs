//! Text components are session-only offers, never executable settings.
use super::*;
use library::sharing::{Shared, candidates};

#[derive(Default)]
pub(super) struct Panel {
    received_page: usize,
    local_page: usize,
    preview: Option<Fingerprint>,
    pending: Vec<Shared>,
    incoming: Vec<Shared>,
    sent: HashSet<Fingerprint>,
}
impl Panel {
    pub(super) fn take(&mut self, mut budget: usize) -> Vec<Shared> {
        let mut out = Vec::new();
        while let Some(last) = self.pending.last() {
            let cost = serde_json::to_vec(last).unwrap().len() + 3;
            if cost > budget {
                break;
            }
            budget -= cost;
            let item = self.pending.pop().unwrap();
            self.sent.insert(item.key());
            out.push(item);
        }
        out
    }
    pub(super) fn valid(&self, items: &[Shared]) -> bool {
        items.is_empty()
            || (items.iter().all(Shared::valid)
                && self
                    .incoming
                    .iter()
                    .chain(items)
                    .map(|x| x.size() + std::mem::size_of::<Shared>())
                    .sum::<usize>()
                    <= MAX)
    }
    pub(super) fn receive(&mut self, items: Vec<Shared>) {
        if items.is_empty() {
            return;
        }
        let mut keys: HashSet<_> = self.incoming.iter().map(Shared::key).collect();
        self.incoming
            .extend(items.into_iter().filter(|x| keys.insert(x.key())));
    }
}
impl Mirror {
    pub(super) fn portable(&self) -> bool {
        self.can_portable && self.local.portable && self.remote.portable
    }
    pub(in crate::devices) fn has_components(&self) -> bool {
        self.portable() && !self.components.incoming.is_empty()
    }
}
impl State {
    fn offer_component(&mut self, key: Fingerprint) {
        if !self.devices.ready || !self.devices.mirror.portable() {
            return;
        }
        let Some(item) = candidates(&self.chats[self.active].skills)
            .into_iter()
            .find(|i| i.key() == key)
        else {
            return;
        };
        let p = &mut self.devices.mirror.components;
        if p.sent.contains(&key) || p.pending.contains(&item) {
            return;
        }
        p.preview = None;
        p.pending.push(item);
        self.sync_after_save();
    }
    fn review_component(&mut self, key: Fingerprint, open: bool) {
        if !self.devices.ready || !self.devices.mirror.portable() {
            return;
        }
        let list = &mut self.devices.mirror.components.incoming;
        if let Some(i) = list.iter().position(|c| c.key() == key) {
            let item = list.remove(i);
            if open {
                item.preview(self)
            }
        }
    }
}
const PAGE: usize = 8;
fn pages(mut view: El, s: &State, total: usize, inbox: bool) -> (El, usize) {
    let p = &s.devices.mirror.components;
    let page =
        if inbox { p.received_page } else { p.local_page }.min(total.saturating_sub(1) / PAGE);
    if total > PAGE {
        let key = if inbox { "received" } else { "local" };
        let count = total.div_ceil(PAGE);
        let choose = move |s: &mut State, i| {
            let p = &mut s.devices.mirror.components;
            if inbox {
                p.received_page = i
            } else {
                p.local_page = i
            }
            p.preview = None;
        };
        view = view.child(
            row()
                .gap(5.)
                .child(button(
                    &format!("{key}-prev"),
                    "Previous",
                    false,
                    s.dark,
                    move |s| choose(s, (page + count - 1) % count),
                ))
                .child(text(format!("{} / {}", page + 1, count)).color(tok::theme(s.dark).text))
                .child(button(
                    &format!("{key}-next"),
                    "Next",
                    false,
                    s.dark,
                    move |s| choose(s, (page + 1) % count),
                )),
        );
    }
    (view, page * PAGE)
}
pub(super) fn view(s: &State) -> El {
    let m = &s.devices.mirror;
    let p = &m.components;
    let note = |label: &str| text(label.to_owned()).wrap().color(tok::theme(s.dark).text);
    let mut out = col().w_full().gap(6.).child(button(
        "sync-portable",
        if m.local.portable {
            "Stop plugin exchange"
        } else {
            "Exchange text plugins"
        },
        m.local.portable,
        s.dark,
        |s| s.toggle_scope("portable"),
    ));
    if !m.portable() {
        return out;
    }
    out=out.child(note("Send a component from this chat, including its path and full text. Review received items before saving. Changes to sync permissions clear pending offers."));
    let (mut out, start) = pages(out, s, p.incoming.len(), true);
    for (i, c) in p.incoming.iter().enumerate().skip(start).take(PAGE) {
        let key = c.key();
        out = out.child(note(&format!("Received · {}", c.label()))).child(
            row()
                .gap(6.)
                .child(button(
                    &format!("component-review{i}"),
                    "Review",
                    false,
                    s.dark,
                    move |s| s.review_component(key, true),
                ))
                .child(button(
                    &format!("component-ignore{i}"),
                    "Discard",
                    false,
                    s.dark,
                    move |s| s.review_component(key, false),
                )),
        );
    }
    let items = candidates(&s.chats[s.active].skills);
    if items.is_empty() {
        out = out.child(note("No portable text in this chat."))
    }
    let epoch = s.devices.epoch;
    let grants = (m.local.generation, m.remote.generation);
    let active = s.active;
    let (mut out, start) = pages(out, s, items.len(), false);
    for (i, c) in items.iter().enumerate().skip(start).take(PAGE) {
        let key = c.key();
        out = out.child(note(&c.label()));
        if p.sent.contains(&key) || p.pending.contains(c) {
            out = out.child(note("Offered this session"));
            continue;
        }
        if p.preview != Some(key) {
            out = out.child(button(
                &format!("component-preview{i}"),
                "Inspect before sending",
                false,
                s.dark,
                move |s| s.devices.mirror.components.preview = Some(key),
            ));
            continue;
        }
        out = out.child(
            col()
                .h(144.)
                .w_full()
                .scroll(ScrollSpec::default())
                .child(note(c.body())),
        );
        out = out.child(button(
            &format!("component-offer{i}"),
            "Send for review",
            false,
            s.dark,
            move |s| {
                let m = &s.devices.mirror;
                if s.devices.epoch == epoch
                    && s.active == active
                    && (m.local.generation, m.remote.generation) == grants
                {
                    s.offer_component(key)
                }
            },
        ));
    }
    out
}
#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::super::tests::{connected, drain};
    use super::*;
    #[test]
    fn offers_require_matching_consent_and_never_auto_install() {
        let mut x = app().headless_runtime((390., 840.), rune::Env::default());
        let mut y = app().headless_runtime((900., 640.), rune::Env::default());
        let (a, b) = (&mut x.state, &mut y.state);
        let (ar, br) = (connected(a, true), connected(b, false));
        a.chats[0].skills.push(serde_json::from_value(serde_json::json!({"source":"org/private","name":"test","revision":"secret","text":"review only","enabled":true})).unwrap());
        let c = candidates(&a.chats[0].skills).pop().unwrap();
        let key = c.key();
        assert!(!serde_json::to_string(&c).unwrap().contains("private"));
        a.toggle_scope("portable");
        a.offer_component(key);
        b.toggle_scope("portable");
        drain(a, b, &ar, &br);
        assert!(!b.devices.mirror.has_components());
        a.offer_component(key);
        a.offer_component(key);
        drain(a, b, &ar, &br);
        assert!(b.devices.has_incoming());
        assert_eq!(b.devices.mirror.components.incoming.len(), 1);
        assert!(b.chats[0].skills.is_empty());
        b.review_component(key, true);
        assert!(b.library.open && b.chats[0].skills.is_empty());
        assert!(!b.devices.mirror.has_components());
        b.toggle_scope("portable");
        drain(a, b, &ar, &br);
        assert!(!a.devices.mirror.portable());
        assert!(a.devices.mirror.components.sent.is_empty());
        b.toggle_scope("portable");
        drain(a, b, &ar, &br);
        a.offer_component(key);
        b.toggle_scope("portable");
        drain(a, b, &ar, &br);
        assert!(!b.devices.mirror.has_components());
    }
}
