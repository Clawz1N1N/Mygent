# Import from other agents

## Discover and manage plugins

Open **Plugins → Plugin Market**. When the market is visible, Mygent searches public GitHub repositories tagged `mygent`, including forks, and caches their public metadata for 30 minutes. Refresh on demand or filter the results locally. GitHub limits one search to 1,000 repositories. Incomplete responses are marked. Network errors preserve the previous catalog. GitHub receives the topic search, without chat content, account credentials or the local filter. No package files are fetched by discovery.

The topic is a discovery label. Anyone can add it. Choose **Review** to resolve a repository to a specific commit and inspect supported files. Review the owner, revision, license and content before approving installation. For an isolated Wasm transform, choose **Inspect** to validate the ABI and review the SHA-256 digest without starting the module. Put a single-file transform in the repository root or directly under `plugins/`, `mygent/` or `.mygent/`. The usual 256 KiB per-file limit applies.

**Starter templates from other agents** lists separate pinned examples from OpenCode, Kilo Code, Continue, Cline, Claude Code, Codex, Hermes and Superpowers. Each entry downloads one text template from its upstream project on request. Local files and archives remain available offline.

Under **Modules and plugins → Installed plugins**, expand an entry to check it, disable it, review an update or remove it. Bulk actions apply to the filtered list. Disabling revokes prompt approvals and prevents new runs or draft insertion on this device. Re-enabling restores manual use. A replacement keeps a disabled plugin disabled. Reapprove trusted instructions in Settings after an update. **Check health** validates the checksum and ABI for Wasm, and the stored content digest for recently installed text skills. Older skills may require reinstallation for content verification. These checks cannot certify a publisher.

**Review update** looks up the default branch's current commit for a repository import and opens a new review. The original pinned example path or chosen package folder is retained. A replacement requires selection and confirmation. Use **Import update** to select a new file for local packages or older installations with no recorded repository URL.

## Formats and installation

To build a skill from your own work, enable **Learn from helpful replies** and choose **Create skill from reply** on a completed response. The first draft is local. **Optional model refinement** lets you check additional summaries from this conversation, edit the draft, and confirm the receiving profile. Only the edited name, draft and checked summaries go to that model. Review for private details before confirming. No fallback profile is selected for this request. The result can be restored, edited or discarded before **Save and activate**.

**Or plugin archive** accepts a ZIP or ZIP-based `.plugin` up to 64 MiB with up to 20,000 entries. The scanner reads Store and Deflate entries in memory and verifies their CRCs. Encrypted, multipart and ZIP64 archives are unsupported. Extract the folder yourself if the browser lacks Deflate support.

For a collection, select one local folder in **Package in repository or archive**, then choose **Review package**. The picker recognizes nested manifests and conventional plugin directories. Only the selected subtree is scanned. External marketplace repositories are never followed automatically. **Filter templates** narrows the review by type, name, description or path. Hidden entries become unchecked.

Supported layouts also include local Codex `agents.*.config_file`, static OpenCode `{file:./path.md}` references, Gemini extension context files, Kiro steering, Roo, Cline and legacy Cursor rule files. MCP import understands VS Code `servers`, Gemini `httpUrl` and Antigravity `serverUrl`. Disabled and process-based entries are skipped. For indexed text arguments use `$ARGUMENTS[0]` for the first whitespace-separated word.

Open **Plugins → Import from other agents**. Pick a folder, select portable files or paste a public GitHub repository URL. A folder preserves naming conventions such as `commands/review.md`. If the platform picker supports only individual files, choose `SKILL.md`, `AGENTS.md`, `*.agent.md`, `*.prompt.md` or the exported config files. Private repositories require a local copy.

For example, enter `https://github.com/obra/superpowers`, click **Review repository** and check the commit, manifest names, ignored files and template contents. To pin a version, use `https://github.com/OWNER/REPO/tree/FULL_COMMIT_SHA/path/to/plugin`. GitHub lists regular files first. Every subsequent file request uses the same full commit. No submodule or symlink is followed. A local folder supplies only the files exposed by the platform picker.

Select templates and click **Install selected templates**. Each item is converted to a text skill and validated by the Rust kernel. Original paths and SHA-256 digests are recorded locally. A replacement revokes prior prompt approval. Click an installed entry, enter arguments and choose **Use once** to prepare an editable draft. No message is submitted automatically. Plain `$ARGUMENTS`, `$1` through `$99` and `{{args}}` support text substitution only. Existing drafts are protected.

To reuse a trusted instruction across chats, explicitly approve that version in **Settings → General → Prompt extensions**. Persistent templates do not interpolate arguments. Large instructions can exhaust the model context. Do not import untrusted content or secrets. Installed text can be included in a separately approved workspace transfer. The receiving device gets an inactive text copy.

| Source | Imported as portable data |
|---|---|
| Claude Code, Codex, Hermes | Plugin JSON metadata, simple Hermes YAML name and version, conventional skill and command trees, Markdown agents, Codex TOML agents with `developer_instructions` |
| OpenCode and Kilo Code | Agent and command Markdown, inline JSON or JSONC `agent.prompt` and `command.template`, remote MCP URLs, static in-package references and rules |
| Kilo Code and Roo Code | Mode-specific rules and JSON `customModes` from `.kilocodemodes` and `.roomodes`, using role definitions and custom instructions only |
| Continue and Cline | Continue `.prompt` text, checks, agents, rules, Cline workflows and skills |
| Other agents | Cursor, Antigravity, Kimi, Muse, Devin and Gemini manifest metadata, Gemini TOML prompts, project instructions, rules, Copilot prompts and agents |
| MCP | Save selected HTTPS and local HTTP endpoints separately. Connect from MCP. No secret headers, process commands or session tokens are imported. Check each URL for embedded secrets before saving it. |

The scanner reads standard relative layouts and explicit in-folder JSON manifest paths. It supports a limited text subset of TOML and YAML. Dynamic file references, globs, hooks, JS, Python, native binaries, external dependencies and foreign permission declarations are not executed. A code-only package needs a dedicated adapter. Imported agent instructions run with the chosen Mygent mode and model. They do not start another host agent. External licenses still apply.

The scan is limited to 192 candidate files, 256 KiB each and 4 MiB in aggregate. Up to 128 templates can be reviewed, with installation subject to the kernel's 128-module limit including built-ins and browser storage quotas. Choose a smaller plugin folder for large monorepos.

Examples of upstream formats include [Superpowers](https://github.com/obra/superpowers), [Codex plugins](https://github.com/openai/plugins), [Claude Code plugins](https://code.claude.com/docs/en/plugins-reference), [OpenCode commands](https://opencode.ai/docs/commands/) and [Hermes Agent](https://github.com/NousResearch/hermes-agent).
