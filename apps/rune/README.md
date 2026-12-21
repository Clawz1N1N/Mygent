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

The browser target uses the browser LanguageModel API. Android and iOS entry points still need packaging and device testing. The main client continues to provide the full project workspace, additional providers, plugin and MCP management, browser controls and device pairing during migration. Production Rune package metadata must explicitly identify the package and version with `MYGENT_RUNE_PACKAGE` and `MYGENT_RUNE_VERSION` for update discovery.

For the separate Windows WebView2 client, [start.ps1](../desktop/fallback/start.ps1) starts the verified local runtime before the view. Build the fallback and desktop launcher first. The optional `-CheckAccounts` flag checks the browser and both signed-in profiles.
