<p align="center"><img src="apps/web/mark.svg" width="68" alt=""></p>
<h1 align="center">Mygent</h1>
<p align="center"><strong>A personal AI agent that runs on your devices</strong><br>Rust · WebAssembly · Offline models · Direct device links</p>
<p align="center">
<a href="https://clawz1n1n.github.io/Mygent/"><img alt="Open Mygent" src="https://img.shields.io/badge/Open_Mygent-e65329?style=for-the-badge"></a>
<a href="https://github.com/Clawz1N1N/Mygent/releases/tag/v0.4.0"><img alt="Downloads" src="https://img.shields.io/badge/Downloads-0.4.0-252524?style=for-the-badge"></a>
</p>
<p align="center">
<a href="https://github.com/Clawz1N1N/Mygent/actions/workflows/check.yml"><img alt="Cross-platform tests" src="https://github.com/Clawz1N1N/Mygent/actions/workflows/check.yml/badge.svg"></a>
<a href="https://github.com/Clawz1N1N/Mygent/actions/workflows/pages.yml"><img alt="Pages deployment" src="https://github.com/Clawz1N1N/Mygent/actions/workflows/pages.yml/badge.svg"></a>
<img alt="Downloads across releases" src="https://img.shields.io/github/downloads/Clawz1N1N/Mygent/total">
<img alt="Last commit" src="https://img.shields.io/github/last-commit/Clawz1N1N/Mygent">
</p>
<p align="center">English · <a href="README.uk.md">Українська</a> · <a href="#get-started">Get started</a> · <a href="#devices">Devices</a> · <a href="#build-and-verify">Development</a></p>

![Mygent with example projects and the provider status bar](media/home.png)

Mygent keeps the chat interface, project data and orchestration on your device. Run a downloaded model offline, connect your own API, or ask multiple models to work together. A second device can follow a task, send a follow-up to its coordinator or perform an approved step.

**0.4.0** · 29 languages for the main controls · 8 composer modes · 6 cloud backup targets · [Verification and limits](docs/coverage-0.4.md)

## What’s new

Select part of a reply to **Add to chat** or **Ask in side chat**. The second option opens a separate conversation in the same project. Follow **Source** to jump back to the original reply. Only the selected text is copied. Your unsent question stays in the original chat.

![Quoting part of a reply](media/quotes.png)

Use **Settings → General → Check for updates**. The web app can refresh its offline files. Desktop and Android builds check the official GitHub release. iOS opens the release for installation through your signing method. [Updates and platform limits](docs/coverage-0.4.md)

- [Coordinate devices](docs/live-workspace.md) from any approved client. During a handoff, **Stop on [device]** interrupts one worker. **Stop on main** cancels the whole turn.
- [Move project files and binaries](docs/peer-files.md) directly between peers. Local models and voice weights stay on their original device.
- Drafts stay on the device. Manage them under **Settings → General**. Use **+** to attach a folder, enable reviewed commands or compact the conversation.
- Use **Plugin Studio** or type **/plugin** to create and review a [plugin recipe](docs/plugin-studio/SKILL.md). [Import existing agent packages](docs/agent-import.md) as reviewed templates.
- [Explore the source changes and platform requirements](docs/workspace-activity.md).

## Get started

1. [Open the web app](https://clawz1n1n.github.io/Mygent/) in a modern browser. Wait for **Ready offline** before disconnecting. Try `/help` without any account. GitHub Pages serves static files. The browser runs the application.
2. Choose **Settings → Models**, or **Add model** in the composer. New profiles start empty. Pick a connection below.
3. Create a project with **+**. Start a chat in that folder. Open **Memory** in the conversation to inspect private, project and shared notes. Start a note with `!` to pin it.
4. Choose **Chat**, **Auto**, **Agent**, **Team**, **Parallel**, **Screen** or **Commands**. Review destinations before sharing data. Click the token counter for seven daily or eight weekly buckets, model totals and available quota windows.

| Connection | How to use it |
|---|---|
| Local | Search [Hugging Face](docs/catalog.md) for public GGUF repositories. Start at 9B parameters, change the slider or numeric field, and scan additional pages. Pick an eligible single-file model. Install it, then choose **Set as dispatcher** or **Use in chat**. Ollama and Browser AI are optional. |
| API | Choose a provider or an OpenAI-compatible base URL. Enter a key, fetch models, select the ones you want, then review reasoning, input formats and token limits. Some endpoints omit metadata or block browser requests. See [media inputs](docs/media-input.md). |
| OAuth | OpenRouter redirects to its own sign-in page using PKCE. It authorizes a billable API key. ChatGPT uses the official Codex CLI. Google Antigravity uses the official `agy` CLI. GitHub Copilot has an optional local [SDK adapter](docs/workspace-activity.md). For desktop subscriptions start `node tools/subscriptions.mjs` and open [the local client](http://127.0.0.1:17349/). Claude is available through Anthropic API billing. Consumer Claude sign-in stays in [Claude Code](https://code.claude.com/docs/en/legal-and-compliance). |
| Voice | In **Settings → Voice input** download the [Whisper Tiny pack](docs/speech.md). The microphone transcribes into an editable draft on this device. |

![Connected subscriptions with fictional account labels and quota data](media/providers.png)

The bottom strip groups enabled accounts by provider. Hover or tap a capsule for details. The startup check requests metadata or official CLI usage. A successful API check means the service answered that check. It cannot guarantee model availability. Subscription percentages show **usage**, only when reported. [Local budgets](docs/budgets.md) support provider, model, account and global limits, cancelable waits up to five minutes and explicitly selected backup accounts.

<details><summary>Model settings, catalog and usage charts</summary>

![Provider sign-in and connection options](media/oauth.png)
![Live Hugging Face search](media/catalog.png)
![Daily input, output and cached tokens](media/usage.png)
</details>

## Work on a project

| Task | Controls |
|---|---|
| Give two models independent work | Select Parallel or enter `/parallel 1,2 task`. Check numbers with `/models`. Participants can ask each other a bounded question. Messages show the sender and recipient. |
| Hand off between stages | Use `/team 1,2,3 task` for research, solution and review. Auto can use a local dispatcher to propose roles and recover from supported errors. |
| Work with files | Open **+ → Files and terminal**. Create, edit and export text files, or use pipelines like `cat notes.txt \| grep release \| sort`. Enable reviewed access for Agent mode. [Browser file boundaries](docs/browser-workspace.md) |
| Extend behavior | Open **Plugins** to inspect kernel modules, bundled features and installed packages. Review trusted instructions and Wasm transforms under **Settings → General → Prompt extensions**. Use **Skills** for SKILL.md, 15 Superpowers skills and reviewed drafts. [Module inventory](docs/registry.md) · [Prompt assembly](docs/prompt-design.md) |
| Connect tools | Open **MCP** for a Streamable HTTP server. Inspect the tool schema, enter JSON and confirm a call. `node tools/mcp.mjs --help` covers the separate desktop client. |
| Inspect a screen | Choose Screen to review a shared frame or screenshot. [Desktop control](docs/control-desktop.md) requires the optional local companion, an interactive desktop and explicit approval. [Design sources](docs/computer-use.md) |

<p align="center"><img src="media/chat.png" width="72%" alt="Local command reference"><img src="media/mobile.png" width="24%" alt="Mobile dark theme"></p>

<details><summary>Inspect the plugin inventory</summary>

![Plugin origins and current status](media/plugins.png)
</details>

## Devices

Pair trusted devices in **Devices**, compare verification codes and enable live access at both ends. The sending device coordinates by default. Select another coordinator in **Run from** to use the current device as a client. The location indicator follows the active step. A reviewed plan can use up to eight ordered device steps, including selected text operations and supported local visual or accessibility assertions.

[Live workspace](docs/live-workspace.md) · [Profile sync](docs/profile-sync.md) · [Android background connection](docs/android-presence.md) · [iOS test lab](docs/ios-lab.md)

- Direct links require a reachable route. There is no central relay or automatic NAT traversal service. Model binaries and speech weights stay on each device.
- Sync compares portable state and offers imports. Review changes before applying them. Eligible manually entered API keys transfer separately between matching profiles after both devices approve. OAuth sessions and native permissions stay local.
- Chat data and private workspace files are stored in the local browser profile. Site data can be cleared or evicted. Save encrypted chat backups with a strong passphrase. Export files separately. Optional remote backups support Google Drive, OneDrive, Dropbox, WebDAV, signed S3 URLs and custom endpoints.
- Network features contact the services you select. API keys in memory expire on reload. Recipients of an approved fallback can see the same request context. Keep private information out of prompts, screenshots and files you do not intend to share.

## Downloads

Get [all artifacts and SHA-256 checksums](https://github.com/Clawz1N1N/Mygent/releases/tag/v0.4.0). The release includes unsigned desktop binaries, an Android debug APK, a buildable iOS project, the static web bundle, local companions and source. Browser storage is isolated per origin. A different host or port has its own data.

| Platform | Entry point |
|---|---|
| Windows x64 | Launch `Mygent-windows-x64.exe`. |
| macOS Intel or Apple Silicon, Linux x64 or ARM64 | Extract the corresponding tarball and run `./mygent`. Desktop automation on Linux requires X11. |
| Android 14+ | Install the debug APK for testing. Background connection is optional. Android can still suspend the process. |
| iPhone or iPad | Open the PWA or build and sign the iOS project with Xcode. Device testing uses a separately signed WebDriverAgent runner. Launching a LiveContainer guest requires LiveContainer. |
| Browser | Use Pages or serve the extracted web bundle on localhost. For example, run `python -m http.server 8080 --bind 127.0.0.1` in the extracted folder. |

## Build and verify

Use Rust stable, the Wasm target, Node.js 26 and npm. The repository contains the offline assets. Rebuild them when changing their sources.

```sh
rustup target add wasm32-unknown-unknown
npm ci --ignore-scripts
npm run build
node node_modules/playwright-core/cli.js install chromium --only-shell
node tools/verify.mjs
node tools/smoke.mjs
cargo test --workspace --locked
```

Screenshots use a disposable Chromium profile with fictional projects, subscription responses and usage figures. The model catalog uses live Hub results. Recreate them locally with `node tools/smoke.mjs --screens`. The synthetic records are only inserted in screenshot mode. The public app ships with no user accounts or demonstration history.
