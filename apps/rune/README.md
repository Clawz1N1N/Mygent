# Mygent on Rune

An independent Rust GUI with a pinned [Rune](https://github.com/anomalyco/rune) revision. Run from the repository root with Rust 1.99.1.

```sh
cargo +1.99.1 run --locked --manifest-path apps/rune/Cargo.toml
cargo +1.99.1 test --locked --lib --manifest-path apps/rune/Cargo.toml
cargo +1.99.1 check --locked --lib --manifest-path apps/rune/Cargo.toml --target wasm32-unknown-unknown
```

Open the model settings in the chat. The API option defaults to an OpenAI-compatible server at `http://127.0.0.1:11434/v1`. Set `MYGENT_RUNE_BASE_URL` and `MYGENT_RUNE_MODEL` to override it. The optional `MYGENT_RUNE_API_KEY` requires an explicit endpoint. Remote endpoints require HTTPS. Redirects are disabled.

ChatGPT and Antigravity need the trusted Mygent host on loopback port 17347 with a signed-in account. Run the desktop host or `node tools/subscriptions.mjs --pair` with the official clients available. Leave the model field empty for the provider default. Switching providers sends the current conversation to the selected provider on the next request. Run the ignored `live_accounts` test only with permission to use both subscriptions.

The native client keeps chat history and drafts in memory for the session. It supports concurrent conversations, late responses, draft recovery after failure, light and dark themes and an animated responsive layout. The browser target uses the browser LanguageModel API. Android and iOS entry points still need packaging and device testing. The main app continues to provide persistent storage, orchestration, plugins, browser controls and device pairing during migration.

For the separate Windows WebView2 client, [start.ps1](../desktop/fallback/start.ps1) starts the verified local runtime before the view. Build the fallback and desktop launcher first. The optional `-CheckAccounts` flag checks the browser and both signed-in profiles.
