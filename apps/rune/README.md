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

## Platform coverage

The web target uses the browser LanguageModel API. Native and web clients still have separate stores. The existing workspace remains available for additional providers, the executable plugin manager, file transfers and mobile device testing. The Rune mobile hosts have source checks only. Their signing, linking and runtime behavior on phones still need verification.

- The optional [iOS project overlay](../ios/project-rune.yml) links a target-specific `libmygent_ui.a` from `MYGENT_RUNE_LIB_DIR` and enables `MYGENT_RUNE`. The retained Rune UIView is the root screen. Its menu opens runner diagnostics, the IPA library or the existing workspace with [device tests](../../docs/ios-lab.md). A separately signed WDA runner must be active on loopback. IPA handoff requires the receiving LiveContainer app.
- Android host selection uses `MYGENT_RUNE_ANDROID`. The input directory contains `rune-android.jar` from the pinned Rune Kotlin sources, the corresponding `kotlin-stdlib.jar` and `arm64-v8a/libmygent_ui.so` or `x86_64/libmygent_ui.so`. The manifest keeps one launcher and private workspace and browser activities. Without these opt-in settings the existing packaging configuration remains in effect.

Production Rune package metadata must explicitly identify the package and version with `MYGENT_RUNE_PACKAGE` and `MYGENT_RUNE_VERSION` for update discovery.

For the separate Windows WebView2 client, [start.ps1](../desktop/fallback/start.ps1) starts the verified local runtime before the view. Build the fallback and desktop launcher first. The optional `-CheckAccounts` flag checks the browser and both signed-in profiles.

## Skills and MCP

Open **Skills & MCP** from the chat list. Search GitHub repositories tagged `mygent` or choose a built-in GitHub source to resolve its current commit and browse the skills at that revision. Review the text before saving it. Each conversation stores up to 12 skills locally, 64 KiB per file. Only enabled skills enter the next model request. New skills start disabled. Updating a skill after review preserves its enabled state. The import covers SKILL.md only. Referenced programs and extra files are excluded.

The **MCP** tab opens a temporary Streamable HTTP connection to the selected documentation service. Review the input schema and enter JSON arguments. **Send arguments** contacts that server. **Add result to draft** inserts a quoted result for review. No tool calls run automatically. Changing chats or leaving the panel discards the connection state and ignores late replies. Servers can restrict browser access via CORS.

## Browser

**Browser** opens a local home screen with three search engines, saved HTTPS bookmarks and up to eight tabs. Only explicit bookmarks and display preferences are saved by Rune. The system web engine maintains its own site data. URLs in bookmarks can contain private query parameters.

Windows uses WebView2, macOS and iOS use WKWebView, and Linux X11 needs WebKitGTK and GTK 3. The embedded engine starts on navigation. **Share & plan** sends a task, visible page excerpt and control labels to the selected model. A site can include sensitive information in displayed text. Review it before sharing. The last step shows input, output and cached tokens, with estimates marked. **Apply once** validates the proposed action against the current tab. Sign-in and secure fields need manual input.

Android opens a private Mygent WebView activity in a separate process. The web target uses a sandboxed frame when allowed by the site. Use the system browser on Wayland and for sites that refuse framing. These routes lack the embedded desktop action panel.

## Devices

Choose a name, create an invitation and compare the pairing code on both devices using a trusted channel. After both confirmations the clients exchange names and receive subsequent renames. The displayed name is a peer-provided label. Trust the code comparison. Send a completed chat, project chats or all completed chats, then review and accept on the other side. Imports create separate chats and skip duplicates. The archive limit is 4 MiB. Settings, account secrets, draft data and local model files are excluded. Message text may contain private data.

- Native Rune peers use direct TLS 1.3 with X25519MLKEM768 and a fresh certificate for the invitation. Enter a reachable local IP and port. Port 0 selects a free port. Invitations expire after five minutes.
- Rune web peers use the existing WebRTC implementation. Serve `mesh.js` and its dependencies alongside the page. Exchange the offer and reply privately. Native TLS and WebRTC are separate transports. Firewalls and NAT may prevent a direct route.

## Desktop computer use

**Computer use → Choose window** starts the embedded Python controller through a private pipe. Use a Python 3.11+ environment with Tk and [the platform dependencies](../../tools/control-requirements.txt). Set MYGENT_PYTHON to its absolute interpreter path if needed. Python runs in isolated mode, so install dependencies in that environment. The optional local host provides another connection on port 17350. See [desktop platform requirements](../../docs/control-desktop.md).

1. Grant access, choose a window and inspect the preview. A session lasts five minutes. A frame expires after 30 seconds.
2. Use **Review local commands** for offline input, one command per line. Alternatively, select an API vision model in chat settings, describe a task and choose **Send this frame and task**. The latter sends the selected image and task to the displayed endpoint.
3. Check the proposed actions before applying them. Each batch accepts at most eight actions and consumes the current frame ID. **Stop & close** clears the preview and terminates the active controller. A request already sent to a provider cannot be recalled.

This adapts [Freefall](https://github.com/walidboulanouar/freefall)'s short feedback loop. The local worker checks focus and geometry, samples the selected window again after input and skips JPEG encoding for unchanged pixels. A repeated model plan on the same unchanged frame is blocked. Continuous voice streaming and an independent fast decision model are outside this loop.

Use `node tools/test-rune-control.mjs` from the repository root with Pillow available to exercise the loopback path on a synthetic window. The ignored Rust library test `direct_pipe` exercises the direct path with MYGENT_PYTHON set. Neither sends real OS input.
