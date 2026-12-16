# Import from other agents

Open **Plugins → Import from other agents**. Pick a folder, select portable files or paste a public GitHub repository URL. A folder preserves naming conventions such as `commands/review.md`. If the platform picker supports only individual files, choose `SKILL.md`, `AGENTS.md`, `*.agent.md`, `*.prompt.md` or the exported config files. Private repositories require a local copy.

For example, enter `https://github.com/obra/superpowers`, click **Review repository** and check the commit, manifest names, ignored files and template contents. To pin a version, use `https://github.com/OWNER/REPO/tree/FULL_COMMIT_SHA/path/to/plugin`. GitHub lists regular files first. Every subsequent file request uses the same full commit. No submodule or symlink is followed. A local folder supplies only the files exposed by the platform picker.

Select templates and click **Install selected templates**. Each item is converted to a text skill and validated by the Rust kernel. Original paths and SHA-256 digests are recorded locally. A replacement revokes prior prompt approval. Click an installed entry, enter arguments and choose **Use once** to prepare an editable draft. No message is submitted automatically. Plain `$ARGUMENTS`, `$1` through `$99` and `{{args}}` support text substitution only. Existing drafts are protected.

To reuse a trusted instruction across chats, explicitly approve that version in **Settings → General → Prompt extensions**. Persistent templates do not interpolate arguments. Large instructions can exhaust the model context. Do not import untrusted content or secrets. Installed text can be included in a separately approved workspace transfer. The receiving device gets an inactive text copy.

| Source | Imported as portable data |
|---|---|
| Claude Code, Codex, Hermes | Plugin JSON metadata, simple Hermes YAML name and version, conventional skill and command trees, Markdown agents, Codex TOML agents with `developer_instructions` |
| OpenCode | Agent and command Markdown, inline JSON or JSONC `agent.prompt` and `command.template`, remote MCP URLs |
| Other agents | Cursor, Antigravity, Kimi, Muse, Devin and Gemini manifest metadata, Gemini TOML prompts, project instructions, rules, Copilot prompts and agents |
| MCP | Save selected HTTPS and local HTTP endpoints separately. Connect from MCP. No secret headers, process commands or session tokens are imported. Check each URL for embedded secrets before saving it. |

The scanner reads standard relative layouts and explicit in-folder JSON manifest paths. It supports a limited text subset of TOML and YAML. Dynamic file references, globs, hooks, JS, Python, native binaries, external dependencies and foreign permission declarations are not executed. A code-only package needs a dedicated adapter. Imported agent instructions run with the chosen Mygent mode and model. They do not start another host agent. External licenses still apply.

The scan is limited to 192 candidate files, 256 KiB each and 4 MiB in aggregate. Up to 128 templates can be reviewed, with installation subject to the kernel's 128-module limit including built-ins and browser storage quotas. Choose a smaller plugin folder for large monorepos.

Examples of upstream formats include [Superpowers](https://github.com/obra/superpowers), [Codex plugins](https://github.com/openai/plugins), [Claude Code plugins](https://code.claude.com/docs/en/plugins-reference), [OpenCode commands](https://opencode.ai/docs/commands/) and [Hermes Agent](https://github.com/NousResearch/hermes-agent).
