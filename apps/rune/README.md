# Mygent on Rune

### Multiple API connections

Apply an API URL and key, select its model, then use **Add selected model to team** in the chat. Choose **Keep API for team & add another** before switching to a second endpoint. Repeat for additional connections. Keys stay in memory for this session and apply only to the exact configured base URL. Reapplying a URL replaces its key. **Forget** removes a secondary connection for future turns. A pending turn keeps its reviewed connection snapshot.

Each chat has its own team and exclusions. **Raise priority** and **Lower priority** rank approved backups. Equal priorities follow the order set with **Move up**. Only pins marked **Allow quota backup** can receive automatic retries with the original context. Review the destination addresses before delegating. The model receives roster IDs and model information, without the connection URLs or keys.

An independent Rust GUI with a pinned [Rune](https://github.com/anomalyco/rune) revision. Run from the repository root with Rust 1.99.1.

```sh
cargo +1.99.1 run --locked --manifest-path apps/rune/Cargo.toml
cargo +1.99.1 test --locked --lib --manifest-path apps/rune/Cargo.toml
cargo +1.99.1 check --locked --lib --manifest-path apps/rune/Cargo.toml --target wasm32-unknown-unknown
```

Open the model settings in the chat. The API option defaults to an OpenAI-compatible server at `http://127.0.0.1:11434/v1`. Set `MYGENT_RUNE_BASE_URL` and `MYGENT_RUNE_MODEL` to override it. The optional `MYGENT_RUNE_API_KEY` requires an explicit endpoint. Remote endpoints require HTTPS. Redirects are disabled.

## Chat budgets

In Rune, open **Limits** in the composer. Choose the account or selected model, then set requests and total tokens for any combination of rolling seconds, minutes, hours, days and weeks. Blank or zero means unlimited. Limits apply across chats on this client. The ledger is stored locally with the session. Clearing the rule clears its usage history.

Lead, worker, translation and synthesis calls reserve request capacity and estimated input before sending. On a successful response the reservation is reconciled with reported input plus output, or an estimate if usage was omitted. Failed attempts retain their reservation. The budget gates new calls. It cannot interrupt a response already streaming or guarantee an exact spend ceiling. Native browser and desktop vision requests share these limits. Image tokens are only known if reported after inference. A blocked private observation requires fresh review and is never queued or transferred to a backup.

In Rune, use **Model → Sounds** for separate question, completion, error and switch tones. **Mute chat** overrides the device settings. The question reminder defaults to 10 seconds. System audio settings and browser autoplay rules still apply.

Leads and workers can ask a clarification with optional choices. Pick an answer or type your own. Answers are shared with the approved team, so keep passwords and keys out of replies. Only the asking task waits. Waiting sends no inference requests. Stop drops outstanding questions and cancels retries. Keep the session open while questions are pending. The official CLIs receive a text protocol through the normal model call. This does not forward interactive CLI permission prompts.

A confirmed payment rejection blocks that route in this session. Use **Recheck after recovery** after topping up. Confirmed gateway failures (502/503) wait 5, 10, 15, then 30 minutes between attempts when no eligible replacement is ready. HTTP 429 uses a numeric Retry-After when available, otherwise a five-minute fallback. An ambiguous network interruption is surfaced to avoid replaying a request that might have been processed.

When a route is at a local limit, approved backups are checked in order. If none is ready, the chat waits for the earliest available window. Each waiting task has its own countdown. The turn shows the nearest retry. **Stop turn** cancels pending attempts for the whole turn. If the prompt exceeds every eligible route’s entire token allowance, reduce the prompt or edit the limits.

## Conversations and model selection

Use **New project** to create a named group with its first chat. **+** on a project adds an empty conversation in the same memory scope. Search temporarily reveals matching conversations inside collapsed groups. Project names are case sensitive.

**Stop** ends the local turn, cancels pending work and frees the composer. A request that has reached a provider may still incur charges. Mygent discards its late output even if another request has since started in that chat. Stopping the worker queue alone lets already running workers report back.

The composer **+** opens agent mentions, files, plugins and MCP. **Compact context** keeps the opening exchange and two latest completed turns within the input window. The first exchange can be excerpted. This is a reversible per-chat selection, not a generated summary. Stored history remains available.

In Rune Web, **Voice input** checks the current site's Whisper models. Download the verified starter model on demand or reuse the model selected in the web workspace. Select **Dictate into draft**, speak for up to 30 seconds, then stop to transcribe. The microphone recording stays on device and the text is editable before sending.

Pin an additional model in a conversation and select **Allow quota backup** to let it receive that task's prompts, history, attachments and worker results. The assigned owner has first choice at each request boundary. Temporary replacements follow descending priority and then pin order. A running request is never restarted just to restore the owner. At 95% reported subscription usage, Mygent requests a concise checkpoint. At 98% it prefers a healthy backup. If all alternatives are blocked, it can still use the remaining allowance. At 100% it waits for the last exhausted window to reset. Explicit HTTP 402/429 responses also trigger handover. Unknown balances, timeouts and ambiguous transport errors do not authorize a replay.

Open **Model** to choose the main provider. A request keeps its original account while it runs. The next request sends the conversation to your new selection.

- **API** accepts an OpenAI-compatible base URL and a masked session key. **Apply endpoint and key** replaces the active credential. Leave the field blank to clear it. The endpoint persists on this device. Re-enter the key after reopening. **Fetch models** uses the active endpoint. Browser connections require CORS and a compatible content security policy.
- **ChatGPT** and **Antigravity** use their official tools via the desktop host. **Add account** creates a private profile and initiates sign-in. Select an existing row to switch or sign in again. **Fetch models** queries the selected account for its catalog, reasoning levels, display name and remaining quota. Profiles without a returned name use a local placeholder.
- **Install verified CLI plugin** uses the pinned Mygent package manager. Pause, resume or cancel a transfer in the chat. Sign-in is a separate step.

The desktop host uses a random loopback port and sends the session token to the GUI through an inherited pipe. Mygent keeps its private profiles and provider packages under `.mygent/rune` in the user's home directory. The Windows Rune installation uses a bundled Node runtime in `Mygent.exe`. Start the main application, which owns the subscription service and closes it when the native GUI exits. The child `runtime/mygent-rune.exe` is an internal component. Starting that file alone can leave the CLI unable to write to the user profile. If service initialization fails, local and API models remain available. The host does not fall back to an unauthenticated endpoint.

The manual Windows workflow targets Rune by default. It passes an existing native GUI via `-RuneBinary` and a portable destination via `-Portable` to [build.ps1](../../tools/windows/build.ps1). Its host requires Node 26 x64 and the Visual Studio developer environment at packaging time. Packaged startup still needs verification. The [development runner](../../tools/rune-runner.mjs) uses the same file-backed loader and private handshake with a local Node runtime. Windows Cargo commands issued from `apps/rune` select it automatically for the GUI and explicitly requested ignored library tests. Regular tests run without the account service. Running Cargo from the repository root requires the runner override below. Setting `MYGENT_RUNE_HOST=external` selects a separately trusted service on port 17347, which may lack private profile creation and installation controls.

To check the launcher against signed-in accounts on Windows x64, use a trusted local checkout and explicit permission to spend subscription quota. These opt-in tests use synthetic messages to exercise parallel delegation, waking the lead, choosing a suggested answer and entering a custom reply. Neither the Rust unit test nor the launcher needs the user's chat history.

```powershell
$env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUNNER = "node ../../tools/rune-runner.mjs"
cargo +1.99.1 test --lib --manifest-path apps/rune/Cargo.toml --locked -- --ignored --exact accounts::tests::live_profile_metadata accounts::tests::private_host_profiles team::live_rune_parallel_handoff team::questions::tests::live_question_roundtrip
Remove-Item Env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUNNER
```

Select part of a reply or quote the whole message. Add a comment, then send it to the current draft or a side chat. **Files** opens one or more UTF-8 documents together, 128 KiB total, or starts from the draft or latest reply. Edit the copy, save via the system picker or add it to the draft. Selecting documents keeps them local.

Use **Slow mode** in the composer to shorten the instruction prefix, consolidate repeated assistant outputs and ask for concise results. The capability guide, permission policy, live instructions and current request remain intact. Workers share the applicable Mygent base and guide with a narrower text-only assignment. They receive no unrelated history, tools or delegation rights.

In **Model**, select an account and choose **Disable account in this chat** before sending. This excludes the profile or active API endpoint from delegation and prevents it from acting as the lead. Other chats keep their selections. **Account usage across chats** lists recorded replies, model names, token totals and output tokens per second including request latency. Earlier records without account attribution are excluded. The API identity is the endpoint, so replacing a key on the same endpoint retains its exclusion and usage group.

Select a model and use **Add selected model to team** for each extra model or subscription profile, then choose the lead. API workers are available only when the selected endpoint matches. Each chat keeps its local roster without keys. Only provider, model, effort and a numeric reference are shared with the lead. The lead can propose any number of independent assignments across the roster, including repeated use of the same model. Review each batch before dispatch. Each worker receives its approved assignment and role in an isolated context. Available device slots determine concurrency. You can stop queued work and synthesis while already sent requests finish. A single worker may finish directly. Otherwise the lead can reconcile reports or request another round. An interrupted request returns to the draft for review. Test this path with the ignored `live_rune_handoff` and `live_rune_parallel_handoff` tests only when authorized to consume both subscriptions.

Rune stores chats, project labels, per-chat preferences, model choice, theme and drafts locally via Rune Prefs. These local settings are unencrypted. Credentials are excluded. The account host remains responsible for authentication. Input includes cache reads. A dash indicates missing data and ≈ marks estimates. The per-chat Tokenade control replaces long identical assistant messages with references only inside a request.

Open **Memory** in a conversation to save, inspect or forget a chat, project or profile note. Each note holds up to 1,024 UTF-8 bytes. Each chat can hold 16 private notes. Projects and the profile share a pool of 64. Project names must match exactly. **Manage other projects** lets you remove notes even if their last chat was deleted. Notes are stored as plain text. Avoid secrets.

### Using models on a phone

**Direct connection.** In **API**, select a preset or a compatible custom endpoint, enter the provider key and choose **Fetch models**. The phone sends requests directly to that endpoint. A device-local Ollama URL refers to the phone itself. Use HTTPS for a remote server. Keys stay in the current process.

- [OpenCode Go](https://opencode.ai/docs/console/api/inference/) uses the Go subscription endpoint. OpenCode Models uses metered billing with a separate endpoint.
- Cline's public list shows usage-based models. For an existing [ClinePass](https://docs.cline.bot/getting-started/clinepass) plan, choose **ClinePass · documented IDs**. The list does not check membership. Only the prefixed IDs use that plan. A browser may block requests under CORS.
- Other presets cover OpenAI, Gemini, Anthropic, DeepSeek, Grok, Kimi, Mistral, Groq, GitHub Models, Hugging Face, OpenRouter and Ollama. API charges can be separate from a consumer subscription.

**Paired connection.** Use the native Rune client on each device. Desktop CLI plugins run on the computer. Keep both clients open and connected.

1. On the computer, select ChatGPT, Antigravity or GitHub Copilot, install the verified plugin if needed, sign in and choose a model. You can also share a configured API model. Claude Code is a desktop companion for sign-in and status only. For Claude inference use the Anthropic API.
2. In **Devices**, compare the verification codes on both screens and confirm each side. On the computer, choose **Share** for the selected model. Repeat to grant other models. Match the six characters after **#** on both devices to identify the same account and model without sharing an email address.
3. On the phone, choose **Use** in **Devices**. You can assign different shared models to tasks. Text, history and instructions travel through the computer to its provider. Each request can spend that account’s balance or quota. The grant contains no API key, provider sign-in, local files or executable.
4. **Stop sharing** revokes one grant. Disconnecting cancels access to all grants. Already submitted requests may finish and incur charges. Reconnect and share again to resume. Check the last response before retrying.

The paired route requires a direct network path. Rune Web uses a different transport. Windows loopback tests exercise real Codex and Antigravity calls. Android 12 device tests used a Windows peer on the same LAN with real Codex and Antigravity accounts. Copilot billing still needs verification.

### Agent profiles and project guidance

Use **+** in the composer or **Agents & project rules** in Settings. Give a role a name and a prompt. Insert it at the cursor with **Mention** or type `@Name` in your message. Names with spaces use `@"Full name"`. Roles appear in blue. A role supplies guidance for this request. The model can retain it for one related follow-up. A fresh mention overrides that continuation. Closing the app ends the continuation.

Project rules stay with the conversation. Scan a project folder with an optional working subdirectory, or choose individual files. Mygent checks supported names such as `AGENTS.md`, `CLAUDE.md`, `CODEX.md` and `OPENCODE.md` from the selected root down to that directory. It skips sibling directories. `AGENTS.override.md` replaces the same directory's `AGENTS.md`. Re-scan after external changes. Reviewed snapshots are local and included in the selected chat’s requests. A role or a file cannot grant extra permissions.

Mygent composes the initial request and rebuilds the lead’s instructions after a worker report. The worker gets its approved assignment, routing information and the current turn’s shared clarifications. Codex receives Mygent’s base instructions in an ephemeral session in an empty working directory. Antigravity receives a transcript with strict tool permissions in a temporary directory. Provider-side rules can still affect inference. Mygent does not give either CLI a project directory or approve independent tool use.

Memory starts off for each conversation. When enabled, Mygent sends up to six notes as reference data in the current user message. Distinct matching words rank first, then scope and recency. The stored transcript stays intact. A model may quote notes in its reply. [Prompt design and context limits](../../docs/prompt-design.md)

## Platform coverage

The web target supports the browser LanguageModel API and direct OpenAI-compatible requests. Native and web clients still have separate stores. The existing workspace remains available for additional providers, full web plugin management, file transfers and additional device controls. The Rune Android ARM64 APK has been exercised on an Infinix X6816D running Android 12. The iOS host and other Android devices still need physical verification.

- The iOS workflow uses the [Rune project overlay](../ios/project-rune.yml) links a target-specific `libmygent_ui.a` from `MYGENT_RUNE_LIB_DIR` and enables `MYGENT_RUNE`. The retained Rune UIView is the root screen. Its menu opens [device tests](../../docs/ios-lab.md) with WebDriverAgent actions, reviewed sequences, stop and screenshot preview, runner diagnostics, the IPA library or the existing workspace. A separately signed WDA runner must be active on loopback. IPA handoff requires the receiving LiveContainer app. **Edit or copy shortcut** changes the launch target or creates a separate shortcut for a different data folder. It does not duplicate the IPA or the guest data.
- Android host selection uses `MYGENT_RUNE_ANDROID`. The input directory contains `rune-android.jar` from the pinned Rune Kotlin sources, the corresponding `kotlin-stdlib.jar` and `arm64-v8a/libmygent_ui.so` or `x86_64/libmygent_ui.so`. The manifest keeps one launcher and private workspace and browser activities. **Device tests** opens the Android control panel for reviewed actions and short Freefall sequences using the test service. The Android workflow prepares both ABIs automatically. Direct calls to the standalone Android packaging script without the native input directory still select the previous workspace.

The desktop workflow sets `MYGENT_RUNE_PACKAGE=desktop` and `MYGENT_RUNE_VERSION`. The GUI uses the Windows launcher format, macOS CPU, AppImage environment or Flatpak ID to filter GitHub release notices. A Linux directory installation uses tar.gz. Development runs skip the automatic check.

The Pages workflow includes the locked Rust WebAssembly runtime. The plain site root opens Rune. OAuth callbacks and deep links stay in the original workspace. **Web workspace** opens `index.html` directly. With an empty Rune history, **Review previous web chats** is offered when the browser exposes the previous IndexedDB database. No messages are read until you request review. Select the chats to copy, or open **Devices** to repeat the review later. The original store stays intact.

For the separate Windows WebView2 client, [start.ps1](../desktop/fallback/start.ps1) starts the verified local runtime before the view. Build the fallback and desktop launcher first. The optional `-CheckAccounts` flag checks the browser and both signed-in profiles.

## Plugins and MCP

The shared Python adapter also accepts standalone FastMCP tools using `@tool`, `Tool.from_function`, `FastMCP.add_tool` and `MCPServer.add_tool`. Only supported stateless functions run locally. External dependencies, authentication and server lifecycle features require a separate MCP connection.

Open **Plugins & MCP** from the chat list. Use **Other agent catalogs** for public GitHub topics covering Claude Code, Codex, OpenCode, Pi, Kiro, Amazon Q, Kilo Code, Hermes, Cursor, Cline, Continue, Gemini, Antigravity and Agent Skills. Only the selected topic is queried. Topic matches do not imply runtime compatibility. Search GitHub repositories tagged Mygent, browse a supported source at a pinned revision or open a local text file. Inspect the instructions before installing. There is no fixed item count. Active instructions share the prompt budget. A package can contain multiple text components. Enable the entries you trust. Skills and rules supply persistent guidance. Start a request with /name to invoke a command or @name for an agent role on that turn. Manifests do not activate their hooks, servers or dependencies.

In the GitHub catalog, choose **Browse script tools** if the repository includes instructions, then filter by filename or directory. **Check and review** downloads one candidate from the exact commit shown, validates it in isolation and displays its source before installation. Repository discovery alone runs no code. Files with the same name in different repositories or directories stay separate. To update a pinned copy, reopen the repository and review the newer revision of that path.

**Scripts** installs a single local JavaScript, TypeScript, Python or Wasm file directly into Mygent. Each tool can be up to 128 KiB. Peer sync batches by remaining packet space. The inbox holds up to 16 MiB of unreviewed data. Installation and replacement leave the tool disabled. Enable it, inspect the input, run once and decide whether to add the result to the draft. A model can suggest a call to an enabled tool. Imported and synchronized responses cannot request one.

Haystack functions support standalone `@tool`, `create_tool_from_function` and stateless `Tool` with simple typed JSON parameters. Pipelines, external dependencies and custom schema keywords are outside the adapter.

Python tools from the OpenAI Agents SDK can import `FunctionTool` from `agents` or `agents.tool`. Mygent calls the stateless `on_invoke_tool(ctx, json_text)` handler with `ctx.tool_name` and `ctx.tool_arguments`. No credentials, SDK session or external dependencies are injected.

For a [Hermes plugin](https://hermes-agent.nousresearch.com/docs/developer-guide/plugins), open the self-contained Python file with `def register(ctx)`. Mygent supplies a local `ctx.register_tool` for stateless handlers that accept one argument dictionary. Use plain JSON arguments for one tool, or `{"name":"triple","arguments":{"n":14}}` for multiple tools. Parameter schemas support nested objects, arrays, types, required fields, enums and `additionalProperties` booleans. Registrations requiring Hermes hooks, credentials, platform policies, custom validation or overrides fail. Dependencies, package manifests and lifecycle events are not loaded.

Native clients run QuickJS and MicroPython inside bounded Wasm interpreters. The web target uses a worker. Supported forms include CommonJS text functions, Python transforms, AutoGen FunctionTool and LangChain StructuredTool.from_function for portable Python functions, Vercel AI SDK text tools with a subset of JSON Schema, standalone LangChain JS DynamicTool and DynamicStructuredTool functions, a subset of OpenCode tools with nested arguments, Pi registerTool examples, self-contained Claude Agent SDK tool definitions and synchronous Python MCP and LangChain decorators. Limited TypeScript annotations are accepted. Web and native MicroPython share the same SDK binding list. Named imports, aliases and qualified imports of supported modules work inside the interpreter. Unsupported approval and guardrail options on OpenAI function tools reject execution. Use a GitHub file URL to resolve a script to a commit, review the source and install it locally. **Check tool** verifies the fingerprint and runtime compatibility without enabling a tool. **Check update** rechecks the original GitHub branch or tag. Matching code keeps its permissions. Review a changed file before replacing the installed version, then enable it separately. Exact commit links stay pinned. Local files, synced tools and older installs without a source URL require manual selection of a replacement. Native Wasm supports the Mygent transform interface and a restricted WASI text stream. Host filesystem access, network access, arbitrary package installation and shell commands are unavailable in these interpreters.

The **MCP** tab stores up to 32 custom Streamable HTTP servers alongside built-in documentation services. Choose **Check enabled servers** or **Check tools** to discover tools without sending chat content or executing them. Results show the last check in this session. A failed check revokes that server’s offers. Successful checks revoke missing or changed tool contracts. Connect manually to search by name or description and inspect a server. Discovery follows cursors with a 60-second pagination deadline and 8 MiB aggregate response budget. Repeated cursors and duplicate tool names produce an error. JSON and event-stream responses are supported. Review the input schema and enter JSON arguments. **Send arguments** contacts that server. **Add result to draft** inserts a quoted result for review. No tool calls run automatically. Changing chats or leaving the panel discards the connection state and ignores late replies. Servers can restrict browser access via CORS.

**Offer in this chat** exposes an individual tool’s reviewed name, description and input schema for the current app session. A chat can offer any number of tools within a combined 64 KiB schema budget. The lead can suggest arguments. **Review MCP** reconnects and compares the schema before opening an editable proposal. Sending arguments and sharing the result remain separate actions. Remove the grant in the MCP tab. Grants do not survive restarts or travel over sync. Closing the library discards the active server connection.

### Next request

After a normal prose reply the model can suggest a short follow-up in the empty composer. Accept with Tab or tap, edit the draft and send it yourself. Escape dismisses the suggestion. Exact-format responses and tool proposals do not require suggestions.

### Automatic backups

Connect Google Drive, OneDrive, Dropbox or WebDAV. Turn on each chat separately. Review the [shared checkpoint format, recovery limits, startup configuration and service quotas](../../docs/cloud-checkpoints.md). Older WebDAV archives remain accessible through **WebDAV · earlier Rune backups**.

Running and final checkpoints include the transcript, recorded requests, handoffs, usage and explicitly included text files. Repeated messages share references before compression. Same-name saves update a selected copy when the prior content matches. Re-select external edits or renamed files. Restoring creates a separate chat and lets you review code before writing a copy. A pending prompt becomes a draft.

### English work mode

Enable **English work** in the composer before sending. The selected model first translates natural-language context, then receives an English work request. Only the final prose answer is translated back. Delegations and tool proposals stay in the working language. Code and identifiers should retain their literal text. The translator sees original text, and its extra requests use the account quota. English can cost more overall. A malformed input translation stops the request. If localization fails, preserve the original answer.

## Browser

**Browser** opens a local home screen with three search engines, saved HTTPS bookmarks and a scrollable tab switcher without a fixed tab cap. Filter saved addresses locally on Home, open a match in the current tab or a new one, or remove it without loading the site. Undo restores the last local removal during the session. Bookmark sync merges links, so a copy saved on another device can return after pairing. Use the arrows to cycle through open tabs or page through the bookmark bar. Desktop and iOS embedded views offer **Find** with forward and reverse search where the web engine supports it. The query runs in the current page context and clears on navigation. Avoid entering secrets as search terms. Only explicit bookmarks and display preferences are saved by Rune. The system web engine maintains its own site data. URLs in bookmarks can contain private query parameters.

Windows uses WebView2, macOS and iOS use WKWebView, and Linux X11 needs WebKitGTK and GTK 3. The embedded engine starts on navigation. **Share & plan** sends a task, visible page excerpt and control labels to the selected model. A site can include sensitive information in displayed text. Review it before sharing. The last step shows input, output and cached tokens, with estimates marked. **Apply once** validates the proposed action against the current tab. Sign-in and secure fields need manual input.

Android opens a private Mygent WebView activity in a separate process. Use the system browser on Wayland.

The web target has a sandboxed preview and a separate **Agent tab** panel on the official Mygent Pages origin. Install the Mygent Browser extension, open a dedicated site, choose **Show**, grant that site in the toolbar and refresh. Pause for manual sign-in. **Read page** previews the excerpt locally. **Share task and excerpt below** sends that observation to the selected on-device or API model only. The model proposes one action. Review it before choosing **Apply once**. Re-read after navigation or a changed control. Returning to the browser discards pending proposals. **Close tab** closes the dedicated site.

On Rune Web, open the extension popup to draft or send a message, stop a turn or open the browser. Each action checks the active chat, model, endpoint and turn against the popup view. It will not replace a draft. Reopen the popup after switching conversations.

The Rune web entry point is `rune.html`. It requires the web-target wasm-bindgen module `mygent_ui.js`, `mygent_ui_bg.wasm` and its snippet imports. A source checkout without that runtime offers a link to the standard client. Installing the extension alone does not install the runtime.

## Importing existing conversations into Rune

While disconnected from peers, open **Devices** and choose **Read this site's Mygent chats** in Rune Web on the same origin and browser profile, or **Choose history JSON** on any Rune client. Select the conversations to copy. Imports preserve completed text turns and project names where provided. Identical conversations in the same project are skipped. The original store remains unchanged and your current chat stays open.

In the original web client, choose **Encrypted backup → Save to device**. In Rune, enter the archive password before choosing the file. The password is independent of cloud credentials. Supported files are encrypted `mygent-archive-v1` chat archives up to 8 MiB and plaintext Mygent version 1 history JSON up to 32 MiB. Rune can also read the chats and project labels from encrypted `mygent-workspace-v1` files up to 8 MiB. Review text skills separately with **Previous skill** and **Next skill**. **Save disabled in active chat** adds the displayed skill to the current chat without enabling it. Review it in Plugins before activation. Chat selection never installs skills. **Queue for MCP review** sends eligible public HTTPS endpoints to the local MCP inbox. Review each address before saving it disabled. No connection is made during migration. Loopback, credential-bearing URLs and custom paths outside the peer sharing allowlist are omitted. This import excludes workspace instructions, notes, account settings, unfinished turns, credentials stored separately from message text, model assignments, attachments, tool permissions, and drafts. Message text itself can contain sensitive data. Matching project names use the same project notes. Enabling all-chat sync later will also share imported conversations.

## Devices

Choose a name, create an invitation and compare the pairing code on both devices using a trusted channel. After both confirmations the clients exchange names and receive subsequent renames. The displayed name is a peer-provided label. Trust the code comparison. Send a completed chat, project chats or all completed chats, then review and accept on the other side. Imports create separate chats and skip duplicates. The archive limit is 4 MiB. Settings, account secrets, draft data and local model files are excluded. Message text may contain private data.

**Send file** transfers one file directly to a verified peer. Choosing it sends immediately. Native clients accept up to 4 MiB minus 194 bytes per file. Rune in the browser uses the web workspace's 5 MiB WebRTC file protocol. Check the name and size, then **Save as…** or discard. Disconnecting drops unsaved transfers. The chat model never receives file bytes. Sensitive filenames and common model formats are blocked, but check the contents yourself before sending.

**Allow shared controls** is a separate permission for compatible Rune peers. Both devices must enable it. Each may stop any active chat on the other device from the chat or Devices panel. A stop targets a single turn, even if its chat moves to the background. An already dispatched provider request may still incur charges. Only chat numbers and temporary turn identifiers are sent automatically by this permission. Changing sync options invalidates old tickets.

Use **Send draft for review** to send the exact visible draft. The receiving device may discard it or open it in a new conversation. The local user chooses when to send it to a model. Unsaved incoming drafts are discarded on disconnect or changes to sync permissions. No files, account credentials or execution permissions are added by the protocol.

**Share live activity** appears for compatible Rune peers. Enable it on both devices to see the connected device's active chat count, pending reviews and worker progress above the composer. No message content, account names, files or execution permissions are shared by this switch. Status stays in memory and clears on disconnect or revocation. Completed chats use their own separate permission.

**Automatic sync** lasts for the current verified connection. Each device chooses what to share. The same option must be enabled at both ends. After a local save, changes are sent in both directions. The receiving client acknowledges storage. Disabling sync stops subsequent imports. Deletions stay local and an item can return on a later pairing.

- **Sync all chats** shares completed text turns and project labels. Matching histories gain new turns. Divergent replies are preserved in separate conversations.
- **Sync bookmarks & appearance** combines saved URLs and synchronizes the search engine, bookmark bar and theme. The inviter wins simultaneous preference changes.
- **Exchange text plugins** is available between compatible Rune clients after mutual opt-in. Choose a skill, command, output style, rule or agent from the current chat, including individual text components of imported packages. Choose **Inspect before sending** to see the exact text. **Send for review** shares that path and text (up to 64 KiB) once per selection. On the other device, open **Devices → Review**, inspect the text and save it to the current chat. The copy starts disabled. No repository identity, activation flags, hooks, server configuration or executable code are imported as settings. Changing sync permissions or disconnecting clears pending offers.
- **Share installed scripts** sends installed files including disabled ones. Recipients review and validate the source locally, then install and enable it separately.
- **Share profile & project notes** sends all saved shared notes. Notes await review in **Memory** before use. Private chat notes stay local.

Messages, bookmark URLs, shared notes and script content may contain private text. The protocol excludes login credentials, cookies, drafts, local model files, live tool sessions and execution permissions.

- **Share selected agent prompts** sends only custom names and prompt text marked **Allow prompt sync**. Both connected devices must opt in. Inspect each received role before saving it under a local name. Editing a role disables sharing for that role. Project rules, selected roles, permissions and local models stay on the originating device.
- **Share selected MCP servers** sends individually approved names and eligible HTTPS addresses. Received entries stay disabled and unshared after review. Loopback addresses, sessions, tool arguments and results stay local.
- Native Rune peers use direct TLS 1.3 with X25519MLKEM768 and a fresh certificate for the invitation. Enter a reachable local IP and port. Port 0 selects a free port. Invitations expire after five minutes. Compatible clients retry a broken connection for up to five minutes while both processes remain open. They authenticate the previously paired device before resuming selected scopes and reconciling missed changes. Manual transfers are not replayed. Disconnecting or restarting clears in-memory trust.
- Rune web peers use the existing WebRTC implementation. Serve `mesh.js` and its dependencies alongside the page. Exchange the offer and reply privately. Temporary interruptions have a 15-second recovery window. Native TLS and WebRTC are separate transports. Firewalls and NAT may prevent a direct route.

## Android device tests

The minimum SDK is 31. D8 and the NDK script read the minimum from the Android manifest. On Android 12, notifications use the existing system permission model. Newer accessibility operations are checked before use.

For a manual end-to-end provider test, use a fresh chat on a test phone. Prepare an empty private scratch directory outside version control. Put the native invitation in `invite.txt` and set `MYGENT_PHONE_REVIEW` to its absolute path. Set `MYGENT_PHONE_PROVIDER` to `codex` or `antigravity`. The signed-in system profile on the computer will spend quota. From `apps/rune` run `cargo +1.99.1 test --locked --lib -- --ignored live_phone_grant --nocapture`. Compare the **entire** value in `compare.txt` with the phone screen before entering it into `verified.txt` and confirming on the phone. Choose the shared model and send `Reply only PHONEOK`. Verify the response on the phone. The test peer exits after the first request. Discard the temporary files.


Both manually written and suggested sequences can return a summary to the originating chat draft. The return ticket is single-use. Failure categories and slowest-step timing help diagnose delays without sharing element IDs or screen text.

On Android, use `scrollTo collectionId 3 0` to move directly to a zero-based row and column in a collection that supports positioning. Follow it with `visible itemId` or `ready itemId` for a distinct item. Mygent checks the collection dimensions before scrolling.

For a range control use `setProgress resourceId 50` then `progress resourceId 50`. The value must be an integer in the advertised range. Mygent verifies the resulting value without retrying the write.

Use `check resourceId` followed by `checked resourceId` or `uncheck resourceId` followed by `unchecked resourceId`. A control that already matches skips the click. The assertion still runs.

Use `stable resourceId` to wait for a visible element with stable geometry even when it is not clickable. The next action on the same target verifies its identity and bounds again. Use `ready resourceId` before tapping a control that appears during a transition. It waits up to ten seconds for the enabled, visible, clickable control to keep its position in the same window for at least 96 ms.


Ask for a plan with resource IDs from your debug application. Open **Device tests · Review plan** for a valid `mygent-android` block in the latest reply. The editor retrieves it from process memory with a single-use ticket valid for 30 seconds. Select the target and review each step locally. Every gesture requires an assertion. Interrupted tests report partial progress. Review whether a gesture may already have run before retrying. When a reviewed sequence from chat finishes, **Add test summary to chat draft** returns only step counts, outcome and duration to the original draft.

## iOS device tests

Before a gesture, the iOS test plan may use `ready` to wait for one visible, enabled accessibility element whose identifier and bounds remain stable for at least 96 ms. If the next gesture targets the same ID, Rune checks the reference and bounds again and stops if either changed. Use `hidden` for one non-displayed match, `gone` for hidden or absent, and `unselected` to check selection state without tapping.

The IPA library records pending handoffs locally across restarts. After confirming installation and saving the guest target, you can keep the shortcut and explicitly remove the local IPA and its Mygent profile data.

For selectable iOS controls, pair **select** with **selected** or **deselect** with **unselected** on the same accessibility ID. The runner skips a redundant tap and still verifies the result. This checks accessibility selection, which may differ from a switch’s value.

If LiveContainer is already in front and ignores the launch URL, use **Restart host and verify guest**. Confirm only after saving guest work. This one-time restart verifies the expected marker before any test actions.

Use **Load last passing sequence** to review a successful LiveContainer test again for the same guest, data folder, host and marker. The local report compares measured step time with the previous successful run only when the plan, guest, folder, host and marker match and the runner session closed. A warning flags a marker also used by another profile on the same host. Use a distinct visible marker per test profile. This in-memory history is cleared by **Forget guest test history** or on exit.

From the IPA library, choose **Test guest in LiveContainer** and **Launch and verify guest**. The loopback WDA session verifies a unique visible guest marker before interaction. Successful host and marker choices are held in memory per guest and data folder. If ending the runner session fails, recover that session before retrying any gestures.


Use **Link guest without IPA** to save a shortcut to an existing LiveContainer guest and container without importing a duplicate. Forgetting a shortcut leaves the installed guest untouched. In Rune, ask for a UI test using accessibility IDs from your test app. **Device tests** and **IPA & LiveContainer** offer **Review plan** when the latest answer contains a valid `mygent-wda` block. Choose an installed test app or linked guest yourself. Review each line before starting. A tap or directional swipe must be followed by an assertion. A linked guest also needs a visible marker specific to that guest. These controls require a signed WebDriverAgent runner on loopback. Guest launches require an installed LiveContainer host. After a reviewed sequence, add a numeric summary to the original chat draft. Screen contents, identifiers and screenshots are excluded. Review the draft before sending.

## Desktop computer use

A single `mygent-window` block in the latest reply can be reviewed against a fresh window preview. Alternatively, choose ChatGPT through the private Codex host or an OpenAI-compatible vision API and explicitly send a preview with a task. This shares that image with the displayed provider. No automatic backup receives it. Inspect the proposed input before approving. **Apply once and refresh** keeps the resulting preview local. **Apply & share next frame** authorizes one additional vision request if the selected window changes and the model, account, chat, task and frame dimensions still match. The next proposed actions still require review. No automatic requests follow a failed input or unchanged frame. **Add summary to draft** returns the input count and preview change status without screenshots, typed text or a claim of task success.

**Computer use → Choose window** starts the embedded Python controller through a private pipe. Use a Python 3.11+ environment with Tk and [the platform dependencies](../../tools/control-requirements.txt). Set MYGENT_PYTHON to its absolute interpreter path if needed. Python runs in isolated mode, so install dependencies in that environment. The optional local host provides another connection on port 17350. See [desktop platform requirements](../../docs/control-desktop.md).

1. Grant access, choose a window and inspect the preview. A session lasts five minutes. A frame expires after 30 seconds.
2. Use **Review local commands** for offline input, one command per line. Alternatively, select a vision-capable ChatGPT or API model in chat settings, describe a task and choose **Send this frame and task**. The latter sends the selected image and task to the displayed endpoint.
3. Check the proposed actions before applying them. Each batch accepts at most eight actions and consumes the current frame ID. **Stop & close** clears the preview and terminates the active controller. A request already sent to a provider cannot be recalled.

This adapts [Freefall](https://github.com/walidboulanouar/freefall)'s short feedback loop. The local worker checks focus and geometry, checks the window and up to 6,912 sampled tiles to detect changes at pointer targets before executing input, samples the selected window again after input and skips JPEG encoding for unchanged pixels. Sampling can miss small changes. A stale target invalidates the plan, even after partial execution. Use `hover X Y` alone to reveal a menu without clicking, then review the refreshed frame. Available desktop actions include double-click, right-click and keyboard navigation with Shift+Tab, Home, End, Page Up and Page Down. A repeated model plan on the same unchanged frame is blocked. Continuous voice streaming and an independent fast decision model are outside this loop.

Use `node tools/test-rune-control.mjs` from the repository root with Pillow available to exercise the loopback path on a synthetic window. The ignored Rust library test `direct_pipe` exercises the direct path with MYGENT_PYTHON set. Neither sends real OS input.
