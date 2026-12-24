//! Only export explicitly chosen portable text. Never import a sender's origin,
//! activation flag, revision, tool permissions, or executable manifest.
use super::*;
use sha2::{Digest, Sha256};

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Shared {
    path: String,
    text: String,
}

impl Shared {
    pub(crate) fn key(&self) -> [u8; 32] {
        let mut digest = Sha256::new();
        digest.update(self.path.as_bytes());
        digest.update([0]);
        digest.update(self.text.as_bytes());
        digest.finalize().into()
    }
    pub(crate) fn valid(&self) -> bool {
        matches!(
            portable::kind(&self.path),
            Some(Kind::Skill | Kind::Rule | Kind::Command | Kind::Agent)
        ) && !self.text.trim().is_empty()
            && !self.text.contains('\0')
            && self.text.len() <= 65536
    }
    pub(crate) fn label(&self) -> String {
        format!(
            "{} · {} bytes · {:x}",
            self.path,
            self.text.len(),
            Sha256::digest(self.text.as_bytes())
        )
        .chars()
        .take(self.path.chars().count() + 32)
        .collect()
    }
    pub(crate) fn body(&self) -> &str {
        &self.text
    }
    pub(crate) fn size(&self) -> usize {
        self.path.len() + self.text.len()
    }
    pub(crate) fn preview(self, s: &mut State) {
        if !self.valid() {
            return;
        }
        s.devices.open = false;
        s.library.show(false);
        let revision = format!("{:x}", Sha256::digest(self.text.as_bytes()));
        s.library.preview = Some(Skill {
            source: format!("peer-{}", &revision[..16]),
            name: portable::name(&self.path, "peer"),
            path: self.path,
            text: self.text,
            revision,
            enabled: false,
        });
    }
}
pub(crate) fn candidates(skills: &[Skill]) -> Vec<Shared> {
    references(skills)
        .into_iter()
        .map(|r| Shared {
            path: r.component.path,
            text: r.component.text,
        })
        .filter(Shared::valid)
        .collect()
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    #[test]
    fn review_preserves_local_provenance_and_disables_incoming_text() {
        let mut rt = app().headless_runtime((390., 840.), rune::Env::default());
        let s = &mut rt.state;
        let mut local = local_text("audit.md", b"local").unwrap();
        local.enabled = true;
        s.chats[0].skills.push(local);
        let share = Shared {
            path: "commands/audit.md".into(),
            text: "peer text".into(),
        };
        for path in [
            "../commands/audit.md",
            ".claude-plugin/plugin.json",
            "hooks/run.js",
            "commands/../../rules/x.md",
        ] {
            assert!(
                !Shared {
                    path: path.into(),
                    ..share.clone()
                }
                .valid()
            );
        }
        share.preview(s);
        assert_eq!(s.chats[0].skills.len(), 1);
        s.install_preview();
        let list = &s.chats[0].skills;
        assert_eq!(list.len(), 2);
        assert!(list[0].enabled && !list[1].enabled);
        assert!(list[1].from_peer());
        assert_eq!(references(list)[0].trigger.as_deref(), Some("/audit"));
        s.chats[0].skills[1].enabled = true;
        let local_alias = references(&s.chats[0].skills)[0].trigger.clone().unwrap();
        assert!(!local_alias.contains(' '));
        let mut prompt = String::new();
        instructions(&s.chats[0].skills, &mut prompt, &local_alias);
        assert!(prompt.contains("local") && !prompt.contains("peer text"));
    }
}
