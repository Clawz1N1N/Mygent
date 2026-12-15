use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Deserialize, Serialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Module {
    pub id: String,
    pub api: u32,
    #[serde(default)]
    pub requires: Vec<String>,
    #[serde(default)]
    pub requests: BTreeSet<String>,
    pub kind: String,
    #[serde(default)]
    pub text: String,
}

pub fn valid_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 96
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        && !s.starts_with('.')
}

pub fn resolve(modules: Vec<Module>) -> Result<Vec<Module>, String> {
    if modules.len() > 128 {
        return Err("Забагато модулів".into());
    }
    let mut pending = BTreeMap::new();
    for m in modules {
        if m.api != 1
            || !valid_id(&m.id)
            || !matches!(m.kind.as_str(), "prompt" | "skill" | "wasm" | "tool")
            || m.text.len() > 65536
            || m.requires.len() > 64
        {
            return Err(format!("Несумісний пакет {}", m.id));
        }
        if pending.insert(m.id.clone(), m).is_some() {
            return Err("Повтор імені плагіна".into());
        }
    }
    let mut order = Vec::new();
    let mut ready = BTreeSet::new();
    while !pending.is_empty() {
        let id = pending
            .iter()
            .find(|(_, m)| m.requires.iter().all(|d| ready.contains(d)))
            .map(|(k, _)| k.clone())
            .ok_or_else(|| format!("Цикл або відсутня залежність у {:?}", pending.keys()))?;
        order.push(pending.remove(&id).unwrap());
        ready.insert(id);
    }
    Ok(order)
}

#[derive(PartialEq, Debug)]
pub enum Decision {
    Allow,
    Confirm,
    Deny,
}

pub fn authorize(module: &Module, permissions: &BTreeSet<String>, effect: &str) -> Decision {
    if !module.requests.contains(effect) || !permissions.contains(effect) {
        return Decision::Deny;
    }
    match effect {
        "attachment.read" | "sandbox.test" | "text.transform" => Decision::Allow,
        "project.write" | "network.send" | "screen.input" => Decision::Confirm,
        _ => Decision::Deny,
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn module(id: &str, dep: &str) -> Module {
        Module {
            id: id.to_string(),
            api: 1,
            requires: if dep.is_empty() {
                vec![]
            } else {
                vec![dep.into()]
            },
            requests: BTreeSet::from(["project.write".into()]),
            kind: "tool".into(),
            text: String::new(),
        }
    }
    #[test]
    fn atomic_order() {
        assert_eq!(
            resolve(vec![module("a", "b"), module("b", "")]).unwrap()[0].id,
            "b"
        );
        assert!(resolve(vec![module("a", "b"), module("b", "a")]).is_err());
        assert!(resolve(vec![module("a", "b")]).is_err());
    }
    #[test]
    fn no_ambient_right() {
        let m = module("a", "");
        assert_eq!(
            authorize(&m, &BTreeSet::new(), "project.write"),
            Decision::Deny
        );
        assert_eq!(
            authorize(&m, &m.requests, "project.write"),
            Decision::Confirm
        );
    }
}
