<p align="center"><img src="apps/web/mark.svg" width="68" alt=""></p>
<h1 align="center">Mygent</h1>
<p align="center"><strong>A personal AI agent that runs on your devices</strong><br>Rust · WebAssembly · Offline models · Direct device links</p>
<p align="center">
<a href="https://clawz1n1n.github.io/Mygent/"><img alt="Open Mygent" src="https://img.shields.io/badge/Open_Mygent-e65329?style=for-the-badge"></a>
<a href="https://github.com/Clawz1N1N/Mygent/actions"><img alt="Build checks" src="https://img.shields.io/badge/Builds-Checks-252524?style=for-the-badge"></a>
</p>
<p align="center">
<a href="https://github.com/Clawz1N1N/Mygent/actions/workflows/check.yml"><img alt="Cross-platform tests" src="https://github.com/Clawz1N1N/Mygent/actions/workflows/check.yml/badge.svg"></a>
<a href="https://github.com/Clawz1N1N/Mygent/actions/workflows/pages.yml"><img alt="Pages deployment" src="https://github.com/Clawz1N1N/Mygent/actions/workflows/pages.yml/badge.svg"></a>

<img alt="Last commit" src="https://img.shields.io/github/last-commit/Clawz1N1N/Mygent">
</p>
<p align="center">English · <a href="README.uk.md">Українська</a> · <a href="#get-started">Get started</a> · <a href="#devices">Devices</a> · <a href="#build-and-verify">Development</a></p>

![Mygent with example projects and the provider status bar](media/home.png)

Mygent keeps the chat interface, project data and orchestration on your device. Run a downloaded model offline, connect your own API, or ask multiple models to work together. A second device can follow a task, send a follow-up to its coordinator or perform an approved step.

> **Distribution** · Older binary releases have been withdrawn. Use the web app or build the current source. No desktop or mobile release is currently published.

[Rune client](apps/rune) · [Tokenade for Mygent](plugins/tokenade) · [Chromium browser](docs/chromium-workspace.md) · [Embedded iOS tests](apps/ios/LinkedGuests.md)

### Daily workflow

- Select one lead model in **Auto** and send your request. The task board is optional. The lead can finish part of a task, send a reviewed assignment to a helper, wait for its reply and continue. Separate agents can use the same model. Use **Tasks** for simultaneous, explicitly routed work. Each handoff shows its author and recipient.
- In **Models → OAuth**, expand the account by email or display name. Choose a reasoning level and open **Limits** in the model row. Each account has separate request and token windows. Antigravity variants share one model row and one budget. Use **Add account** to sign in with another private profile.
- Open **Plugins** to check installed packages, disable selected plugins, review an update or remove a package. **Plugin Market** discovers public GitHub repositories tagged [mygent](https://github.com/topics/mygent) while the view is open. Review pinned imports before installation. Third-party templates are imported as instructions. Supported manifests can also declare [reviewed Wasm tools](docs/registry.md#portable-tools-in-a-third-party-package) for Agent mode. Host executables are excluded.
- Open **+ → Agents & project rules** to save a custom role. Insert a blue mention at the cursor or type `@Reviewer` or `@"Code reviewer"`. The model can retain the role for one related follow-up. Reviewed project instructions stay with the conversation. **Plugins → Prompt extensions** applies approved changes on the next model request.
- **English work** in the composer asks the selected model to translate context before work and localize only the final reply. Translation adds model requests and can increase total token use.
- To back up the web theme and selected prompts, mark each prompt for cloud backup, connect a folder in **Backups → Automatic chat backups**, then choose **Back up settings**. Remembering access enables startup checks. Review changes before applying them. Imported prompts wait for approval in **Agents & project rules**.
- Turn on **EN** for a web chat to translate requests and context before work. Mygent keeps the original transcript, exchanges intermediate results in English and translates final replies into the language of your request. Translation consumes extra model requests and tokens. A failed input translation stops the turn. If the final translation fails, Mygent keeps the original result. Explicit routes remain available, while automatic local GGUF planning is skipped in this mode.
- **Backups → Automatic chat backups** connects a cloud folder. Turn on the cloud switch for each chat. Compressed, encrypted checkpoints include recorded prompts and actions. Sharing project text requires a separate choice. See [shared storage, recovery and service quotas](docs/cloud-checkpoints.md).
- Open **MCP** to check connected servers, update the list of tools, revoke access, disconnect or forget a saved address. Credentials remain in the live connection. Refreshing a server revokes previous tool approvals.


29 languages for the main controls · 8 composer modes · 6 cloud backup targets

## What you can do with Mygent

| Capability | How it works |
|---|---|
| **Work in a dedicated browser** | Choose **Browser** on desktop, open a page and select **Ask Mygent**. Watch the agent tab, take control for sign-in or work in personal tabs. On iOS, an isolated in-app browser grants access per website while Mygent is active. The [Chrome and Firefox extension](docs/browser-extension.md) is for the hosted web app. |
| **Comment on a reply** | Select a passage, add a comment by typing or dictating, then review the quotes before sending. You can also ask in a side chat. Motion respects your reduced-motion setting. |
| **Set a permission policy per chat** | Choose **Always ask**, **Ask for risky actions** or **Full access** in the composer. The selected folder and site permissions still apply. Overwrites, destructive actions and sensitive operations require review. Model changes display a notification and an optional short sound. |
| **Route work between models** | Open **Tasks** below the token counter. Let the lead propose assignments or enter your own goals, run them together or in sequence, and give each goal its own ordered list of models and accounts. Multiple workers can share a model and account. Work queues when the device has no free slots. Review a plan proposed by the main model or edit it yourself. |
| **Keep local inference separate** | Import a GGUF file or search the live Hugging Face catalog. Choose a chat model and an optional smaller dispatcher independently. The dispatcher can suggest assignments and handle interruptions without writing the final answer. |
| **Control costs and interruptions** | Set shared or individual request and token budgets. See provider usage, active workers and the countdown to a known reset. Use approved fallback accounts when a request cannot start. |
| **Work across your devices** | [Pair trusted devices](docs/live-workspace.md), name them, follow the current step and send follow-ups from a second screen. Interrupt just the active worker or stop the whole turn. [Transfer folders and builds](docs/peer-files.md) while keeping installed model weights on the original device. |
| **Build a reusable skill library** | Turn a helpful reply into a draft skill, refine it with selected summaries and approve it for future chats. Use [Plugin Studio](docs/plugin-studio/SKILL.md) to create a recipe or [import packages](docs/agent-import.md) containing instructions, commands, agents and MCP definitions. |
| **Keep projects organized** | Group chats and control memory at chat, project or profile level. Recover unsent drafts locally. Attach folders, review file edits and compact earlier context from the **+** menu. |
| **Dictate offline** | Choose a microphone, check the input level and download compatible Whisper ONNX models. Switch between installed versions and edit the transcript before sending. |
| **Review actions on real devices** | Inspect shared frames, approve desktop actions and run supported Android or iOS checks. Available actions depend on the operating system, permissions and companion software. |

Select part of a reply to **Add to chat** or **Ask in side chat**. A side conversation stays in the same project. **Source** jumps back to the original reply. Only the selected text is copied. Your unsent question stays in the original chat.

![Quoting part of a reply](media/quotes.png)

## Get started

1. [Open the web app](https://clawz1n1n.github.io/Mygent/) in a modern browser. Wait for **Ready offline** before disconnecting. Try `/help` without any account. GitHub Pages serves static files. The browser runs the application.
2. Choose **Settings → Models**, or **Add model** in the composer. New profiles start empty. Pick a connection below.
3. Create a project with **+**. Start a chat in that folder. Open **Memory** in the conversation to inspect private, project and shared notes. Start a note with `!` to pin it.
4. Choose **Chat**, **Auto**, **Agent**, **Team**, **Parallel**, **Screen** or **Commands**. Review destinations before sharing data. Click the token counter for seven daily or eight weekly buckets, model totals and available quota windows.

| Connection | How to use it |
|---|---|
| Local | Search [Hugging Face](docs/catalog.md) for public GGUF repositories. Start at 9B parameters, change the slider or numeric field, and scan additional pages. Pick an eligible single-file model. Install it, then choose **Set as dispatcher** or **Use in chat**. You can also import a local GGUF file. Find Ollama under API. |
| API | Choose a provider or an OpenAI-compatible base URL. Enter a key, fetch models, select the ones you want, then review reasoning, input formats and token limits. Some endpoints omit metadata or block browser requests. See [media inputs](docs/media-input.md). |
| OAuth | Choose a provider and configure the model on the connected account. OpenRouter and Hugging Face support browser authorization. API usage can incur charges. ChatGPT uses the official Codex CLI. Antigravity uses the official agy CLI. GitHub Copilot requires the optional local SDK. The Claude Code plugin opens the official CLI for sign-in and reports its status. Consumer Claude chat stays in [Claude Code](https://code.claude.com/docs/en/legal-and-compliance). |
| Voice | In **Settings → Voice input** download a [Whisper model](docs/speech.md). The microphone transcribes into an editable draft on this device. |

**Android and iOS in Rune** · Use **API** for a direct provider connection. To use a desktop subscription, verify both devices in **Devices**, share a selected model on the computer, then choose **Use** on the phone. The computer processes requests until you revoke access or disconnect. [Routes, costs and limitations](apps/rune/README.md#using-models-on-a-phone).

**Desktop subscriptions** · Open **Settings → Models → OAuth** in the dedicated desktop app. Approve the provider plugin download. The upper-right panel shows transfer progress, verification and installation. Pause, resume or cancel a transfer there. Mygent verifies each package before installing it in your private directory. The app includes a Node runtime.

1. For ChatGPT, choose **Private account** and **Sign in**, or choose **Use this computer’s Codex sign-in** and **Use signed-in account**. For each additional ChatGPT login, select **+ Add account** and complete the official sign-in. Each profile has its own credentials and quota report.
2. ChatGPT, Antigravity and Copilot load their model lists on connection. Expand the account to choose a model, enable it or mark it as a backup. **Fetch models** refreshes that account's list. Account labels use the name, email or username when the provider exposes it.

**ChatGPT and Antigravity on the website** · Start the desktop client with the matching provider plugins on this computer. In the web app open **Settings → Models → OAuth** and select **Sign in** for each provider. Choose **Add account** to pair another login. Each popup lets you choose an existing desktop profile and grants access to that one profile for 30 minutes. Close one window to disconnect that profile. A static web page alone cannot launch a local CLI. [Provider setup and restrictions](docs/runtime-providers.md)

![Connected subscriptions with fictional account labels and quota data](media/providers.png)

The bottom strip groups enabled accounts by provider. Hover or tap a capsule for **quota remaining** and reset times where reported. For example, 86% used appears as **14% left**. API indicators reflect the last metadata check. A successful check cannot guarantee model availability. The chat header tracks input, output and cached tokens separately. Set [local budgets](docs/budgets.md) in the bottom strip for a provider, model, account or all requests. Choose windows from one second to 30 days and approve fallback accounts. If every eligible route is temporarily blocked with a known reset time, keep the tab open for automatic resumption.

<details><summary>Model settings, catalog and usage charts</summary>

![Provider sign-in and connection options](media/oauth.png)
![Live Hugging Face search](media/catalog.png)
![Daily input, output and cached tokens](media/usage.png)
</details>

## Work on a project

| Task | Controls |
|---|---|
| Answer a clarification | A lead or worker can pause and offer options. Choose one or type a reply. All approved participants receive the answer on their next request. Keep secrets out of shared replies. |
| Manage interruptions | Set backup priorities per chat. Workers can wait for quota resets without polling the model. If all eligible accounts need credit, top up and choose the account to retry. Keep the chat open while a task is waiting. |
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

- Direct links require a reachable route. A mutual device can introduce two peers for a direct connection or forward their encrypted traffic over one hop. No public relay or automatic NAT traversal service is included. Model binaries and speech weights stay on each device.
- Sync compares portable state and offers imports. Review changes before applying them. Eligible manually entered API keys transfer separately between matching profiles after both devices approve. OAuth sessions and native permissions stay local.
- Chat data and private workspace files are stored in the local browser profile. Site data can be cleared or evicted. Save encrypted chat backups with a strong passphrase. Export files separately. Optional remote backups support Google Drive, OneDrive, Dropbox, WebDAV, signed S3 URLs and custom endpoints.
- Network features contact the services you select. API keys in memory expire on reload. Recipients of an approved fallback can see the same request context. Keep private information out of prompts, screenshots and files you do not intend to share.

## Downloads

[Desktop installation for development builds](docs/desktop-distribution.md)

The following table describes the Rune targets configured on this branch. Their final packages and physical device behavior still need verification. Desktop, web and mobile clients have separate local profiles. Back up your existing chats before moving between them.

| Platform | Entry point |
|---|---|
| Windows x64 | The per-user MSI lets you choose a folder and shortcuts. The portable EXE extracts its embedded runtime locally. The default workflow selects Rune. The legacy Windows option keeps the previous Electron and WebView2 clients. |
| Linux x64 and ARM64 | Extract the tar.gz and run `./bin/mygent`, or make the AppImage executable. The native Flatpak targets GNOME Platform 49. Desktop control requires X11. |
| macOS Intel and Apple Silicon | Mount the matching DMG and drag **Mygent.app** into Applications. The build is ad-hoc signed without Apple notarization. |
| Android 12+ | Install the debug APK for testing. Background connection is optional. Android can still suspend the process. |
| iPhone and iPad | Sign the unsigned IPA including its Live Activity extension with compatible provisioning profiles, or build in Xcode. Device testing requires a separately signed WebDriverAgent runner. Launching guests requires LiveContainer. |
| Browser | [Open the static web app](https://clawz1n1n.github.io/Mygent/). Each browser origin has its own local storage. |

Use **Settings → General → Check for updates**. The PWA refreshes cached files. Prefer the matching installation package for MSI, AppImage, Flatpak and macOS. Upgrade from earlier macOS tarballs by downloading the DMG manually.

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

For the full [browser extension test](tools/browser-extension-test.mjs), install full Chromium with `node node_modules/playwright-core/cli.js install chromium` and run `node tools/browser-extension-test.mjs`. The [archived verification report](docs/coverage-0.6.md) covers the withdrawn build only. See [third-party notices](docs/THIRD-PARTY-NOTICES.txt).

Screenshots use a disposable Chromium profile with fictional projects, subscription responses and usage figures. The model catalog uses live Hub results. Recreate them locally with `node tools/smoke.mjs --screens`. The synthetic records are only inserted in screenshot mode. The public app ships with no user accounts or demonstration history.
