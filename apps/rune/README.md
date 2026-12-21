# Mygent on Rune

An independent Rust GUI with a pinned [Rune](https://github.com/anomalyco/rune) revision. Run from the repository root with Rust 1.99.1.

```sh
cargo +1.99.1 run --locked --manifest-path apps/rune/Cargo.toml
cargo +1.99.1 test --locked --lib --manifest-path apps/rune/Cargo.toml
cargo +1.99.1 check --locked --lib --manifest-path apps/rune/Cargo.toml --target wasm32-unknown-unknown
```

Open the model settings in the chat. The API option defaults to an OpenAI-compatible server at `http://127.0.0.1:11434/v1`. Set `MYGENT_RUNE_BASE_URL` and `MYGENT_RUNE_MODEL` to override it. The optional `MYGENT_RUNE_API_KEY` requires an explicit endpoint. Remote endpoints require HTTPS. Redirects are disabled.

## Conversations and model selection

Open **Model** and choose API, ChatGPT or Antigravity. **Fetch models** queries the selected account. Supported reasoning levels appear below the selected model. The API panel also accepts a custom ID. Account labels and remaining quota come from the local service. ChatGPT and Antigravity require a trusted Mygent host on loopback port 17347 with a signed-in account. Switching providers sends the current conversation to the selected provider on the next request.

Use **Optional helper** to allow a lead to propose one assignment per turn. Mygent shows the exact task before forwarding it. The worker receives only the approved assignment and its role. It may finish directly or wake the lead with its report. An interrupted request returns to the draft for review. Test this path with the ignored `live_rune_handoff` test only when authorized to consume both subscriptions.

Rune stores chats, project labels, per-chat preferences, model choice, theme and drafts locally via Rune Prefs. These local settings are unencrypted. Credentials are excluded. The account host remains responsible for authentication. Input includes cache reads. A dash indicates missing data and ≈ marks estimates. The per-chat Tokenade control replaces long identical assistant messages with references only inside a request.

Open **Memory** in a conversation to save, inspect or forget a chat, project or profile note. Each note holds up to 1,024 UTF-8 bytes. Each chat can hold 16 private notes. Projects and the profile share a pool of 64. Project names must match exactly. **Manage other projects** lets you remove notes even if their last chat was deleted. Notes are stored as plain text. Avoid secrets.

Memory starts off for each conversation. When enabled, Mygent sends up to six notes as reference data in the current user message. Distinct matching words rank first, then scope and recency. The stored transcript stays intact. A model may quote notes in its reply. [Prompt design and context limits](../../docs/prompt-design.md)

## Platform coverage

The web target uses the browser LanguageModel API. Native and web clients still have separate stores. The existing workspace remains available for additional providers, full web plugin management, file transfers and additional device controls. The Rune mobile hosts have source checks only. Their signing, linking and runtime behavior on phones still need verification.

- The optional [iOS project overlay](../ios/project-rune.yml) links a target-specific `libmygent_ui.a` from `MYGENT_RUNE_LIB_DIR` and enables `MYGENT_RUNE`. The retained Rune UIView is the root screen. Its menu opens [device tests](../../docs/ios-lab.md) with WebDriverAgent actions, reviewed sequences, stop and screenshot preview, runner diagnostics, the IPA library or the existing workspace. A separately signed WDA runner must be active on loopback. IPA handoff requires the receiving LiveContainer app.
- Android host selection uses `MYGENT_RUNE_ANDROID`. The input directory contains `rune-android.jar` from the pinned Rune Kotlin sources, the corresponding `kotlin-stdlib.jar` and `arm64-v8a/libmygent_ui.so` or `x86_64/libmygent_ui.so`. The manifest keeps one launcher and private workspace and browser activities. **Device tests** opens the Android control panel for reviewed actions and short Freefall sequences using the test service. Without these opt-in settings the existing packaging configuration remains in effect.

Production Rune package metadata must explicitly identify the package and version with `MYGENT_RUNE_PACKAGE` and `MYGENT_RUNE_VERSION` for update discovery.

For the separate Windows WebView2 client, [start.ps1](../desktop/fallback/start.ps1) starts the verified local runtime before the view. Build the fallback and desktop launcher first. The optional `-CheckAccounts` flag checks the browser and both signed-in profiles.

## Plugins and MCP

Open **Plugins & MCP** from the chat list. Search GitHub repositories tagged Mygent, browse a supported source at a pinned revision or open a local text file. Inspect the instructions before installing. Each chat can keep 12 entries. A package can contain multiple text components. Enable the entries you trust. Skills and rules supply persistent guidance. Start a request with /name to invoke a command or @name for an agent role on that turn. Manifests do not activate their hooks, servers or dependencies.

**Scripts** installs a single local JavaScript, Python or Wasm file directly into Mygent. You can store 16 tools up to 128 KiB each. Installation and replacement leave the tool disabled. Enable it, inspect the input, run once and decide whether to add the result to the draft. A model can suggest a call to an enabled tool. Imported and synchronized responses cannot request one.

Native clients run QuickJS and MicroPython inside bounded Wasm interpreters. The web target uses a worker. Supported examples include a CommonJS text function, a Python transform function and a subset of OpenCode tools with scalar arguments. Native Wasm supports the Mygent transform interface and a restricted WASI text stream. Host filesystem access, network access, arbitrary package installation and shell commands are unavailable in these interpreters.

The **MCP** tab opens a temporary Streamable HTTP connection to the selected documentation service. Review the input schema and enter JSON arguments. **Send arguments** contacts that server. **Add result to draft** inserts a quoted result for review. No tool calls run automatically. Changing chats or leaving the panel discards the connection state and ignores late replies. Servers can restrict browser access via CORS.

## Browser

**Browser** opens a local home screen with three search engines, saved HTTPS bookmarks and up to eight tabs. Only explicit bookmarks and display preferences are saved by Rune. The system web engine maintains its own site data. URLs in bookmarks can contain private query parameters.

Windows uses WebView2, macOS and iOS use WKWebView, and Linux X11 needs WebKitGTK and GTK 3. The embedded engine starts on navigation. **Share & plan** sends a task, visible page excerpt and control labels to the selected model. A site can include sensitive information in displayed text. Review it before sharing. The last step shows input, output and cached tokens, with estimates marked. **Apply once** validates the proposed action against the current tab. Sign-in and secure fields need manual input.

Android opens a private Mygent WebView activity in a separate process. The web target uses a sandboxed frame when allowed by the site. Use the system browser on Wayland and for sites that refuse framing. These routes lack the embedded desktop action panel.

## Devices

Choose a name, create an invitation and compare the pairing code on both devices using a trusted channel. After both confirmations the clients exchange names and receive subsequent renames. The displayed name is a peer-provided label. Trust the code comparison. Send a completed chat, project chats or all completed chats, then review and accept on the other side. Imports create separate chats and skip duplicates. The archive limit is 4 MiB. Settings, account secrets, draft data and local model files are excluded. Message text may contain private data.

**Automatic sync** lasts for the current verified connection. Each device chooses what to share. The same option must be enabled at both ends. After a local save, changes are sent in both directions. The receiving client acknowledges storage. Disabling sync stops subsequent imports. Deletions stay local and an item can return on a later pairing.

- **Sync all chats** shares completed text turns and project labels. Matching histories gain new turns. Divergent replies are preserved in separate conversations.
- **Sync bookmarks & appearance** combines saved URLs and synchronizes the search engine, bookmark bar and theme. The inviter wins simultaneous preference changes.
- **Share installed scripts** sends installed files including disabled ones. Recipients review and validate the source locally, then install and enable it separately.
- **Share profile & project notes** sends all saved shared notes. Notes await review in **Memory** before use. Private chat notes stay local.

Messages, bookmark URLs, shared notes and script content may contain private text. The protocol excludes login credentials, cookies, drafts, local model files, live tool sessions and execution permissions.

- Native Rune peers use direct TLS 1.3 with X25519MLKEM768 and a fresh certificate for the invitation. Enter a reachable local IP and port. Port 0 selects a free port. Invitations expire after five minutes.
- Rune web peers use the existing WebRTC implementation. Serve `mesh.js` and its dependencies alongside the page. Exchange the offer and reply privately. Native TLS and WebRTC are separate transports. Firewalls and NAT may prevent a direct route.

## Desktop computer use

**Computer use → Choose window** starts the embedded Python controller through a private pipe. Use a Python 3.11+ environment with Tk and [the platform dependencies](../../tools/control-requirements.txt). Set MYGENT_PYTHON to its absolute interpreter path if needed. Python runs in isolated mode, so install dependencies in that environment. The optional local host provides another connection on port 17350. See [desktop platform requirements](../../docs/control-desktop.md).

1. Grant access, choose a window and inspect the preview. A session lasts five minutes. A frame expires after 30 seconds.
2. Use **Review local commands** for offline input, one command per line. Alternatively, select an API vision model in chat settings, describe a task and choose **Send this frame and task**. The latter sends the selected image and task to the displayed endpoint.
3. Check the proposed actions before applying them. Each batch accepts at most eight actions and consumes the current frame ID. **Stop & close** clears the preview and terminates the active controller. A request already sent to a provider cannot be recalled.

This adapts [Freefall](https://github.com/walidboulanouar/freefall)'s short feedback loop. The local worker checks focus and geometry, samples the selected window again after input and skips JPEG encoding for unchanged pixels. A repeated model plan on the same unchanged frame is blocked. Continuous voice streaming and an independent fast decision model are outside this loop.

Use `node tools/test-rune-control.mjs` from the repository root with Pillow available to exercise the loopback path on a synthetic window. The ignored Rust library test `direct_pipe` exercises the direct path with MYGENT_PYTHON set. Neither sends real OS input.
