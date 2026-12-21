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

The browser target uses the browser LanguageModel API. Android and iOS entry points still need packaging and device testing. The main client continues to provide the full project workspace, additional providers, broader plugin and MCP management, browser controls and device pairing during migration. Production Rune package metadata must explicitly identify the package and version with `MYGENT_RUNE_PACKAGE` and `MYGENT_RUNE_VERSION` for update discovery.

For the separate Windows WebView2 client, [start.ps1](../desktop/fallback/start.ps1) starts the verified local runtime before the view. Build the fallback and desktop launcher first. The optional `-CheckAccounts` flag checks the browser and both signed-in profiles.

## Skills and MCP

Open **Skills & MCP** from the chat list. Choose a GitHub source to resolve its current commit and browse the skills at that revision. Review the text before saving it. Each conversation stores up to 12 skills locally, 64 KiB per file. Only enabled skills enter the next model request. Updating a skill preserves its enabled state. The import covers SKILL.md only. Referenced programs and extra files are excluded.

The **MCP** tab opens a temporary Streamable HTTP connection to the selected documentation service. Review the input schema and enter JSON arguments. **Send arguments** contacts that server. **Add result to draft** inserts a quoted result for review. No tool calls run automatically. Changing chats or leaving the panel discards the connection state and ignores late replies. Servers can restrict browser access via CORS.

## Desktop computer use

**Computer use → Choose window** starts the embedded Python controller through a private pipe. Use a Python 3.11+ environment with Tk and [the platform dependencies](../../tools/control-requirements.txt). Set MYGENT_PYTHON to its absolute interpreter path if needed. Python runs in isolated mode, so install dependencies in that environment. The optional local host provides another connection on port 17350. See [desktop platform requirements](../../docs/control-desktop.md).

1. Grant access, choose a window and inspect the preview. A session lasts five minutes. A frame expires after 30 seconds.
2. Use **Review local commands** for offline input, one command per line. Alternatively, select an API vision model in chat settings, describe a task and choose **Send this frame and task**. The latter sends the selected image and task to the displayed endpoint.
3. Check the proposed actions before applying them. Each batch accepts at most eight actions and consumes the current frame ID. **Stop & close** clears the preview and terminates the active controller. A request already sent to a provider cannot be recalled.

This adapts [Freefall](https://github.com/walidboulanouar/freefall)'s short feedback loop. The local worker checks focus and geometry, samples the selected window again after input and skips JPEG encoding for unchanged pixels. Continuous voice streaming and an independent fast decision model are outside this loop.

Use `node tools/test-rune-control.mjs` from the repository root with Pillow available to exercise the loopback path on a synthetic window. The ignored Rust library test `direct_pipe` exercises the direct path with MYGENT_PYTHON set. Neither sends real OS input.
