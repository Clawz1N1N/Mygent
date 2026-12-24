//! Portable, data-only components. Never resolve code, hooks, environment or network paths.
use super::{Result, Value, valid};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum Kind {
    Skill,
    Rule,
    Command,
    Agent,
    Package,
}

impl Kind {
    pub fn label(self) -> &'static str {
        match self {
            Self::Skill => "Skill",
            Self::Rule => "Rule",
            Self::Command => "Command",
            Self::Agent => "Agent",
            Self::Package => "Package",
        }
    }
    pub fn prefix(self) -> Option<char> {
        match self {
            Self::Command => Some('/'),
            Self::Agent => Some('@'),
            _ => None,
        }
    }
}

pub fn kind(path: &str) -> Option<Kind> {
    if path.len() > 512
        || !path.split('/').all(|s| {
            valid(s)
                && !matches!(
                    s.to_ascii_lowercase().as_str(),
                    ".git"
                        | "node_modules"
                        | "vendor"
                        | "build"
                        | "dist"
                        | "target"
                        | ".venv"
                        | "secrets"
                        | "credentials"
                        | ".env"
                        | "__pycache__"
                )
        })
    {
        return None;
    }
    let lower = path.to_ascii_lowercase();
    let parts: Vec<_> = lower.split('/').collect();
    let (name, dirs) = parts.split_last()?;
    let has = |dir: &str| dirs.contains(&dir);
    if *name == "plugin.json"
        && dirs.last().is_some_and(|d| {
            matches!(
                *d,
                ".codex-plugin"
                    | ".claude-plugin"
                    | ".cursor-plugin"
                    | ".hermes-plugin"
                    | ".kimi-plugin"
                    | ".antigravity-plugin"
            )
        })
    {
        return Some(Kind::Package);
    }
    if *name == "skill.md" {
        return Some(Kind::Skill);
    }
    if matches!(
        *name,
        ".cursorrules"
            | ".clinerules"
            | ".roorules"
            | ".windsurfrules"
            | ".kilocoderules"
            | "agents.md"
            | "agents.override.md"
            | "codex.md"
            | "opencode.md"
            | "mygent.md"
            | "claude.md"
            | "gemini.md"
            | "copilot-instructions.md"
            | "soul.md"
            | "conventions.md"
            | "qwen.md"
    ) || name.ends_with(".instructions.md")
    {
        return Some(Kind::Rule);
    }
    if name.ends_with(".prompt") || name.ends_with(".prompt.md") {
        return Some(Kind::Command);
    }
    if !name.ends_with(".md") && !name.ends_with(".mdc") {
        return None;
    }
    // VS Code used .chatmode.md before migrating to .agent.md.
    if name.ends_with(".agent.md") || name.ends_with(".chatmode.md") {
        return Some(Kind::Agent);
    }
    // The innermost directory determines whether a prompt belongs to a command or an agent.
    for d in dirs.iter().rev() {
        match *d {
            "command" | "commands" | "prompts" | "workflows" | "output-styles" => {
                return Some(Kind::Command);
            }
            "agent" | "agents" => return Some(Kind::Agent),
            "steering" | "rules" | ".clinerules" | ".kilocoderules" | ".roorules" => {
                return Some(Kind::Rule);
            }
            _ => {}
        }
    }
    if has(".cursor") && name.ends_with(".mdc") {
        return Some(Kind::Rule);
    }
    None
}
pub fn name(path: &str, repo: &str) -> String {
    let mut chunks = path.rsplit('/');
    let file = chunks.next().unwrap_or_default();
    let lower = file.to_ascii_lowercase();
    let fallback = repo.rsplit('/').next().unwrap_or(repo);
    match kind(path) {
        Some(Kind::Skill) => chunks.next().unwrap_or(fallback),
        Some(Kind::Package) => chunks.nth(1).unwrap_or(fallback),
        _ => [".agent.md", ".chatmode.md", ".prompt.md"]
            .into_iter()
            .find_map(|suffix| lower.strip_suffix(suffix).map(|stem| &file[..stem.len()]))
            .or_else(|| file.rsplit_once('.').map(|(s, _)| s))
            .filter(|s| !s.is_empty())
            .unwrap_or(file),
    }
    .to_owned()
}
#[derive(Serialize, Deserialize)]
pub struct Component {
    pub path: String,
    pub text: String,
}
#[derive(Serialize, Deserialize)]
pub struct Bundle {
    pub name: String,
    pub version: String,
    pub components: Vec<Component>,
    pub unsupported: Vec<String>,
}

fn metadata(raw: &Value, field: &str) -> String {
    raw[field]
        .as_str()
        .filter(|s| {
            s.len() <= 128
                && !s.chars().any(|c| {
                    c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
                })
        })
        .unwrap_or("")
        .to_owned()
}
pub fn read_manifest(raw: &str, manifest: &str, files: &[String]) -> Result<(Bundle, Vec<String>)> {
    if kind(manifest) != Some(Kind::Package) || !files.iter().any(|f| f == manifest) {
        return Err("Missing manifest.".into());
    }
    let data: Value = serde_json::from_str(raw).map_err(|_| "Invalid plugin JSON.")?;
    let title = metadata(&data, "name");
    if title.trim().is_empty() {
        return Err("Missing plugin name.".into());
    }
    let root = manifest
        .rsplitn(3, '/')
        .nth(2)
        .map(|s| format!("{s}/"))
        .unwrap_or_default();
    let mut bundle = Bundle {
        name: title,
        version: metadata(&data, "version"),
        components: vec![],
        unsupported: vec![],
    };
    for k in [
        "hooks",
        "mcpServers",
        "lspServers",
        "apps",
        "tools",
        "scripts",
        "dependencies",
    ] {
        if data.get(k).is_some() {
            bundle.unsupported.push(k.to_owned())
        }
    }
    let mut selected = vec![];
    for (key, directory, kind_wanted) in [
        ("skills", "skills", Kind::Skill),
        ("commands", "commands", Kind::Command),
        ("agents", "agents", Kind::Agent),
        ("rules", "rules", Kind::Rule),
        // Treat output styles as opt-in, turn-scoped commands.
        ("outputStyles", "output-styles", Kind::Command),
    ] {
        let mut paths = vec![];
        let mut defaults = true;
        match &data[key] {
            Value::Null => {}
            Value::String(s) => paths.push(s.as_str()),
            Value::Array(list) if list.len() <= 64 => {
                defaults = !list.is_empty();
                for item in list {
                    paths.push(item.as_str().ok_or("Expected local component paths.")?)
                }
            }
            _ => {
                bundle.unsupported.push(key.into());
                continue;
            }
        }
        if defaults && paths.is_empty() {
            paths.push(directory)
        }
        for path in paths {
            let path = path
                .strip_prefix("./")
                .unwrap_or(path)
                .trim_end_matches('/');
            if !path.split('/').all(valid) {
                return Err("Only repository-local package paths are supported.".into());
            }
            let path = format!("{root}{path}");
            let prefix = format!("{path}/");
            for file in files {
                if (file == &path || file.starts_with(&prefix))
                    && kind(file) == Some(kind_wanted)
                    && !selected.contains(file)
                {
                    selected.push(file.clone());
                    if selected.len() > 12 {
                        return Err("Over 12 components. Review individual files instead.".into());
                    }
                }
            }
        }
    }
    if selected.is_empty() {
        return Err("No portable text components found. Review individual files instead.".into());
    }
    Ok((bundle, selected))
}

pub async fn package(repo: &str, revision: &str, path: &str, files: &[String]) -> Result<Bundle> {
    let raw = super::preview(repo, revision, path).await?;
    let (mut bundle, paths) = read_manifest(&raw, path, files)?;
    let mut bytes = 0;
    for path in paths {
        let text = super::preview(repo, revision, &path).await?;
        bytes += text.len();
        if bytes > 65536 {
            return Err("Package exceeds 64 KiB. Review individual files instead.".into());
        }
        bundle.components.push(Component { path, text });
    }
    Ok(bundle)
}

// Same reviewed repository revisions as the web catalog. Preview is always required.
pub const PICKS: &[(&str, &str, &str, &str)] = &[
    (
        "Pi · Remove unnecessary edits",
        "badlogic/pi-mono",
        "fff9c0621a431511fe4aff4dc1fd6ea6c68904c2",
        ".pi/prompts/deslop.md",
    ),
    (
        "Claude Code · Code review",
        "anthropics/claude-plugins-official",
        "03ee161f621d745fa84a4b88e935cebdbf446fd3",
        "plugins/code-review/commands/code-review.md",
    ),
    (
        "Codex · Build macOS apps",
        "openai/plugins",
        "b81fd9eb0c96f5cfa06cab4479560bdec4c52592",
        "plugins/build-macos-apps/skills/test-triage/SKILL.md",
    ),
    (
        "OpenCode · Spellcheck",
        "anomalyco/opencode",
        "3d7a012f4bf829704bd9c6fac94761f75eaf8691",
        ".opencode/command/spellcheck.md",
    ),
    (
        "Hermes · Meeting action items",
        "NousResearch/hermes-agent",
        "35ee9b9acefe61751292a3fc3383c2a4f710fbce",
        "skills/productivity/meeting-action-items/SKILL.md",
    ),
    (
        "Superpowers · Writing plans",
        "obra/superpowers",
        "522986dabe61efd8bee711a6ffe30df679cf6195",
        "skills/writing-plans/SKILL.md",
    ),
    (
        "Kilo Code · Review an upstream merge",
        "Kilo-Org/kilocode",
        "44ee6a5462e1eab8fb408e24db685c0bf86d5851",
        ".kilo/command/review-upstream-merge.md",
    ),
    (
        "Continue · Generate unit tests",
        "continuedev/continue",
        "5522c6f44ca0ac3528b37244818fbfa39b5af470",
        ".continue/prompts/core-unit-test.prompt",
    ),
    (
        "Cline · Writing documentation",
        "cline/cline",
        "9989d14323e87ca176c90916100e9437751b9129",
        ".clinerules/workflows/writing-documentation.md",
    ),
];

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn styles_stay_inside_package_and_respect_explicit_selection() {
        let path = "plugins/report/.claude-plugin/plugin.json";
        let files = [
            path,
            "plugins/report/output-styles/concise.md",
            "plugins/report/output-styles/detail.md",
            "plugins/report/output-styles/run.js",
            "plugins/other/output-styles/draft.md",
        ]
        .map(String::from);
        let select = |raw| read_manifest(raw, path, &files).map(|(_, files)| files);
        assert_eq!(select(r#"{"name":"report"}"#).unwrap(), files[1..3]);
        assert_eq!(
            select(r#"{"name":"report","outputStyles":"./output-styles/detail.md"}"#).unwrap(),
            files[2..3]
        );
        assert!(select(r#"{"name":"report","outputStyles":[]}"#).is_err());
        assert!(select(r#"{"name":"report","outputStyles":"../other/output-styles"}"#).is_err());
    }
    #[test]
    fn path_and_manifest_boundaries() {
        for bad in [
            "../commands/ok.md",
            "a/%2e%2e/agents/ok.md",
            "commands/hook.js",
            "agents/../../secrets/key.md",
            "commands/https://bad.md",
            "node_modules/a/agents/dependency.md",
            "scripts/run.py",
            "LICENSE.md",
        ] {
            assert!(kind(bad).is_none(), "{bad}");
        }
        for family in [".codex-plugin", ".claude-plugin", ".cursor-plugin"] {
            let path = format!("plugins/demo/{family}/plugin.json");
            let candidates = vec![
                path.clone(),
                "plugins/demo/commands/go.md".into(),
                "plugins/other/agents/steal.md".into(),
                "plugins/demo/skills/test/SKILL.md".into(),
                "plugins/demo/hooks/script.sh".into(),
            ];
            let (summary,selected)=read_manifest(r#"{"name":"test","version":"1.2","commands":["./commands/go.md"],"hooks":"unused","mcpServers":{}}"#,&path,&candidates).unwrap();
            assert_eq!(summary.unsupported, ["hooks", "mcpServers"]);
            assert_eq!(
                selected,
                [
                    "plugins/demo/skills/test/SKILL.md",
                    "plugins/demo/commands/go.md"
                ]
            );
            assert!(
                read_manifest(
                    r#"{"name":"test","commands":["../other"]}"#,
                    &path,
                    &candidates
                )
                .is_err()
            );
        }
        assert_eq!(
            super::super::repository("https://github.com/author/repo.git").unwrap(),
            "author/repo"
        );
        for bad in [
            "https://user@github.com/a/b",
            "https://other.com/o/r",
            "a/b/tree/main",
            "../b",
            "a/b?secret=x",
        ] {
            assert!(super::super::repository(bad).is_err());
        }
    }
}
