# Import from other agents

OpenCode plugins can provide a map of local tools through `export const MyPlugin: Plugin = async () => ({ tool: { ... } })`. Import `Plugin` and `tool` from `@opencode-ai/plugin`. Select one tool with `{"name":"twice","arguments":{"x":21}}` when multiple tools are registered. Mygent calls the factory with an empty context inside QuickJS. Additional hooks, shell access, SDK clients, arbitrary TypeScript and external modules are unsupported. A plugin returning other hooks alongside tools is rejected during execution.

Hugging Face [smolagents Tool](https://github.com/huggingface/smolagents/blob/main/src/smolagents/tools.py) subclasses can run in the Rune and browser MicroPython sandboxes. Use one top-level `from smolagents import Tool` or `from smolagents.tools import Tool`. Define `name`, `inputs`, `output_type`, optional `setup()` and synchronous `forward()`. Each call creates a fresh instance. JSON arguments and outputs support string, integer, number, boolean, array, object and any. Remote models, media, host services and external dependencies are unavailable. Multiple tools use `{"name":"multiply","arguments":{"n":21}}`.

Google ADK `Agent` and `LlmAgent` support lists of local functions. Pydantic AI supports `Agent(tools=[...])` and `@agent.tool_plain`. Mygent uses its own model and instructions. These adapters do not start another SDK agent, provide a context object or service network clients. Diagnostic prints are excluded from Python function results. The [upstream ADK example](https://github.com/google/adk-python/blob/636c3bc77bfd780ed293912286ab8435b07842eb/contributing/samples/live/parallel_tools_agent/agent.py) tests named function selection without controlling real appliances.

## Discover and manage plugins

Open **Plugins → Plugin Market**. When the market is visible, Mygent searches public GitHub repositories tagged `mygent`, including forks, and caches their public metadata for 30 minutes. Refresh on demand or filter the results locally. GitHub limits one search to 1,000 repositories. Incomplete responses are marked. Network errors preserve the previous catalog. GitHub receives the topic search, without chat content, account credentials or the local filter. No package files are fetched by discovery.

The topic is a discovery label. Anyone can add it. Choose **Review** to resolve a repository to a specific commit and inspect supported files. Review the owner, revision, license and content before approving installation. For an isolated Wasm transform, choose **Inspect** to validate the ABI and review the SHA-256 digest without starting the module. Put a single-file transform in the repository root or directly under `plugins/`, `mygent/` or `.mygent/`. The usual 256 KiB per-file limit applies.

**Starter templates from other agents** lists separate pinned examples from Pi, OpenCode, Kilo Code, Continue, Cline, Claude Code, Codex, Hermes and Superpowers. Each entry downloads one text template from its upstream project on request. Local files and archives remain available offline.

Under **Modules and plugins → Installed plugins**, expand an entry to check it, disable it, review an update or remove it. Bulk actions apply to the filtered list. Disabling revokes prompt approvals and prevents new runs or draft insertion on this device. Re-enabling restores manual use. A replacement keeps a disabled plugin disabled. Reapprove trusted instructions in Settings after an update. **Check health** validates the checksum and ABI for Wasm, and the stored content digest for recently installed text skills. Older skills may require reinstallation for content verification. These checks cannot certify a publisher.

**Review update** looks up the default branch's current commit for a repository import and opens a new review. The original pinned example path or chosen package folder is retained. A replacement requires selection and confirmation. Use **Import update** to select a new file for local packages or older installations with no recorded repository URL.

## JavaScript and Python text tools

The web client and shells that use it can run single-file tools locally. Import a file directly or pick a package from **Plugins → Import from other agents**. The scanner finds scripts at the root and directly inside `mygent/`, `.mygent/`, `plugins/`, `tools/`, `.opencode/tools/`, `.kilocode/tools/` and `.hermes/tools/`. A supported JSON manifest can also declare `mygent.abi` set to 1 and `mygent.tools` entries with `id`, `path` and the file's raw `sha256`.

Select **Inspect** to check syntax without executing the source. Read the code and confirm installation. The installed digest covers the language identifier and source together. Use `/run <id> <text>` or approve the installed version for Agent mode under **Settings → General → Prompt extensions**. Disabling or replacing the tool revokes approval.

QuickJS accepts `.js`, `.mjs` and `.cjs` with a default function export, CommonJS function export, `transform(text)` or `run(text)`. Return a string or a local Promise that resolves to one within 1,024 jobs. A standalone OpenCode tool receives a JSON object instead of plain text. Place its import on a separate line. Supported schema helpers are `string()`, `number()`, `boolean()`, `enum(values)`, `describe()` and `optional()`.

```js
import { tool } from "@opencode-ai/plugin"
export default tool({
  args: { message: tool.schema.string() },
  async execute(args) { return args.message.trim() }
})
```

MicroPython accepts a `.py` file defining `transform(text)`, `run(text)` or `main(text)` that returns a string synchronously.

```python
def transform(text):
    return " ".join(text.split())
```

Each invocation runs in a disposable worker. Limits are 128 KiB of source, 64 KiB each for UTF-8 input and output, and 2 seconds. These adapters provide no host files, network, timers, browser bridge, npm packages or native CPython modules. A valid syntax check does not guarantee runtime compatibility. Review tool output before acting on it.

### Local SDK tools

Install a standalone script directly in Mygent. Each enabled script runs locally after review. Every chat model can propose a call. When a file registers one tool, supply its JSON argument object directly. For several tools, specify the registered name and arguments, such as `{"name":"add","arguments":{"a":21,"b":13}}`.

- [Pi extensions](https://github.com/badlogic/pi-mono/blob/617e7da0bd6958c390fb4c2fa78b03a7fb4313e1/packages/coding-agent/docs/extensions.md) can register local text tools immediately or from a `session_start` handler. The adapter sends a synthetic start event once per disposable invocation. No Mygent session data or Pi client is exposed. `StringEnum`, simple inline enum arrays with `as const`, TypeBox numeric bounds, string lengths and array sizes are supported. Other event types, inactive tools and tools requiring indirect exposure are rejected. Only final text content is returned.
- OpenAI Agents JS `tool` and Mastra `createTool` run local functions with supported schema checks. The in-process adapter accepts simple agent declarations and rejects tools that depend on approval, guardrails or request context.
- Google ADK JavaScript accepts standalone `FunctionTool` declarations with local handlers, supported Zod schemas and an optional `LlmAgent` or `Agent` containing all registered tools. Mygent executes the selected function without starting the SDK model. Confirmation settings, callbacks and other SDK policy options are rejected. Limited TypeScript support covers simple result interfaces and async handlers with one destructured primitive field and a named Promise result. The pinned [upstream weather and time example](https://raw.githubusercontent.com/google/adk-js/b0f884a887ad674cd3d1f87afbce43e07f36b346/dev/samples/agent_with_tool.ts) exercises named tool selection and input checks using its local weather fixture. Time-dependent tools should not rely on the isolated clock.
- MCP JavaScript supports `registerTool` and the older `server.tool` form with text results. Python supports local FastMCP functions and Claude Agent SDK `@tool` declarations with basic typed arguments. Coroutines must finish without external I/O.
- [Claude Agent SDK for TypeScript](https://unpkg.com/@anthropic-ai/claude-agent-sdk@0.3.357/sdk.d.ts) supports standalone `tool(name, description, schema, handler)` declarations and `createSdkMcpServer({name, tools})` in JS-compatible files. Import both helpers together when defining a server. Only its listed tools run. Handlers get validated arguments and an empty context. Successful text blocks are joined with newlines. Server instructions, duplicate registrations, binary content and error results are rejected. This adapter starts no server or Claude process.
- Standalone Python tools may use [CrewAI](https://github.com/crewAIInc/crewAI/blob/main/lib/crewai/src/crewai/tools/base_tool.py) `@tool` with an optional positional name, [Semantic Kernel](https://github.com/microsoft/semantic-kernel/blob/main/python/semantic_kernel/functions/kernel_function_decorator.py) `@kernel_function`, or [LlamaIndex](https://github.com/run-llama/llama_index/blob/main/llama-index-core/llama_index/core/tools/function_tool.py) `FunctionTool.from_defaults(fn=...)` with optional name and description keywords. A standalone async function can use `async_fn`. Mygent runs these declarations in MicroPython. Bound object methods, custom SDK schemas, usage counters and external callbacks require the original SDK and are unsupported.
- Strands Python supports standalone `from strands import tool` functions with `@tool`, including explicit names and descriptions. Only registered functions can be selected. Tools requiring injected context or hooks are rejected. Legacy `from mcp.server import FastMCP` scripts register their decorated functions without starting a server. The shared tests exercise the upstream [Strands greeting tools](https://github.com/strands-agents/sdk-python/blob/a0fcc14dc99af9a99aa061d543dbfe549622fa8c/strands-py/tests/fixtures/say_tool.py) and [calculator](https://github.com/strands-agents/samples/blob/7f8564d5fcda40cc79d1438f5184c450bd9daf16/python/07-ux-demos/triage-agent/backend/mcp_servers/calculator_server.py).
- [Google ADK](https://github.com/google/adk-python/blob/main/src/google/adk/tools/function_tool.py) supports `FunctionTool(func=...)`. [Agno](https://github.com/agno-agi/agno/blob/main/libs/agno/agno/tools/decorator.py) and [Microsoft Agent Framework](https://github.com/microsoft/agent-framework/blob/main/python/packages/core/agent_framework/_tools.py) support `@tool`. [Anthropic](https://github.com/anthropics/anthropic-sdk-python/blob/main/src/anthropic/lib/tools/_beta_functions.py) supports `@beta_tool` and `@async_beta_tool`. These decorators accept optional `name` and `description` keywords. Mygent registers the standalone functions directly on both Rune and web. Requests for SDK-specific approvals, allowed callers, custom schemas or callbacks fail at execution before the function runs.
- Keep imports on their own lines. Agent clients, SDK servers, model connections and dependencies outside the script remain unavailable. TypeScript support is limited to JS-compatible syntax and selected Pi annotations.

[Shared cases](../tests/rune-script-cases.json) pin upstream examples by commit and SHA-256, including OpenAI's history tutor, Mastra's weather stub and Anthropic's calculator. Run the public cases with `MYGENT_LIVE_MARKET=1` in the Rune Web worker suite or select the ignored `public_guest_adapters` test in Rune.

Bundled interpreters come from [quickjs-wasi 3.10.0](https://www.npmjs.com/package/quickjs-wasi/v/3.10.0) and [MicroPython WebAssembly PyScript 1.29.0-6](https://www.npmjs.com/package/@micropython/micropython-webassembly-pyscript/v/1.29.0-6). See [license notices](../apps/web/plugin-interpreters-license.txt).

## WASI text filters

The web host runs a subset of [WASI Preview 1](https://github.com/WebAssembly/WASI/blob/snapshot-01/phases/snapshot/docs.md) directly in an isolated Web Worker. Import a standalone `.wasm` file, inspect the digest, confirm installation and use `/run <id> <input>`. To let a model request the filter, approve its installed version in **Settings → General → Prompt extensions** and use Agent mode. Each invocation asks before passing the proposed text to the filter. Disabling or replacing the filter revokes this grant.

Compatible commands export `memory` and `_start`. The only supported imports from `wasi_snapshot_preview1` are `fd_read`, `fd_write`, `fd_close`, `fd_fdstat_get`, `fd_seek` and `proc_exit`. Input arrives on stdin exactly as provided. Mygent returns UTF-8 stdout and discards stderr. The three streams are nonseekable. There is no file, environment, network or process access. Inspection validates the binary without invoking its entry point.

Limits per invocation are 2 seconds, 2 MiB of linear memory, 64 KiB of input and 64 KiB of combined output. Mygent caps a command's single unbounded memory before instantiation. Commands with shared memory, automatic startup sections or unbounded function tables are unsupported. The maximum table size is 4,096 entries.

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
| Pi | `package.json` → `pi.prompts` files, folders, `*.md`, `**/*.md` and exclusions with `!`. **Use once** handles quoted input, `$1`, `$@`, `${1:-default}`, `${@:-default}` and `${@:N:L}` slices. |
| Kiro and Amazon Q | JSON profiles under `.kiro/agents` or `.amazonq/agents`, inline prompts and `file://` references to Markdown or plain text inside the selected tree. Select the entire project for references outside the agents folder. Review MCP addresses separately. |
| Kilo Code and Roo Code | Mode-specific rules and JSON `customModes` from `.kilocodemodes` and `.roomodes`, using role definitions and custom instructions only |
| Continue and Cline | Continue `.prompt` text, checks, agents, rules, Cline workflows and skills |
| Other agents | Cursor, Antigravity, Kimi, Muse, Devin and Gemini manifest metadata, Gemini TOML prompts, project instructions, rules, Copilot prompts and agents |
| MCP | Save selected HTTPS and local HTTP endpoints separately. Connect from MCP. No secret headers, process commands or session tokens are imported. Check each URL for embedded secrets before saving it. |

The scanner reads standard relative layouts and explicit in-folder JSON manifest paths. It supports a limited text subset of TOML and YAML. Outside the Pi patterns above it skips glob expansion. Dynamic file references, hooks, native binaries, external dependencies and foreign permission declarations are skipped. Code outside the supported script and Wasm interfaces needs a dedicated adapter. Imported agent instructions run with the chosen Mygent mode and model. They do not start another host agent. External licenses still apply.

The scan is limited to 192 candidate files, 256 KiB each and 4 MiB in aggregate. Up to 128 templates can be reviewed, with installation subject to the kernel's 128-module limit including built-ins and browser storage quotas. Choose a smaller plugin folder for large monorepos.

Examples of upstream formats include [Superpowers](https://github.com/obra/superpowers), [Codex plugins](https://github.com/openai/plugins), [Claude Code plugins](https://code.claude.com/docs/en/plugins-reference), [OpenCode commands](https://opencode.ai/docs/commands/) and [Hermes Agent](https://github.com/NousResearch/hermes-agent).
