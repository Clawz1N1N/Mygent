# Mygent 0.5.0 verification and limits

[Cross-platform checks](https://github.com/Clawz1N1N/Mygent/actions/runs/50032593181) · [Desktop packages](https://github.com/Clawz1N1N/Mygent/actions/runs/50031920618) · [Pages deployment](https://github.com/Clawz1N1N/Mygent/actions/runs/50031914771)

## What was checked

- The local run used 179 Node tests with Chromium, a real GGUF, a simulated microphone with recorded speech and the desktop control fixture. The Rust workspace ran eight tests. GitHub runners exercised Linux, Windows, macOS, Android and iOS build paths. The Actions tests can skip local model and microphone fixtures when weights are unavailable.
- The [extension check](../tools/browser-extension-test.mjs) runs full Chromium with a disposable loopback permission standing in for the toolbar gesture. It tests the inactive tab, navigation, scrolling, typing, click validation, sensitive forms, pausing and revocation. The Mygent UI test separately uses synthetic site and model responses. The agent requires the extension for site automation. It has no general access to mobile browser tabs.
- The published site loaded offline from its service worker with 113 cached assets. A disposable browser profile paired with a signed-in Codex CLI through `node tools/subscriptions.mjs --pair`, added one ChatGPT subscription, checked status and disconnected. This check did not send a generation request, pay for API usage or perform a fresh account login. In the Windows test environment Codex reported access denied for its temporary directory when launched through the Rust host. The separate Node pairing command worked. Other provider adapters were tested with fixtures.
- A three-client introduction test exercises direct and forwarded encrypted connections over simulated existing links. The WebRTC workspace test covers a real local browser channel, a reviewed handoff, project files, a binary and a plugin transfer. No public rendezvous service is included. Peers need a reachable path or a mutually connected forwarding device. This is not an independent cryptographic audit.
- The Android APK uses the same debug signer as 0.4.0. The iOS device archive and simulator include the app and Live Activity extension. Package assembly compares every web resource against the APK, iOS builds, Windows portable host and Linux tarballs. The physical device matrix, native microphone hardware, sleep behavior, independent app signing and every installer have not been exercised on hardware.

## What stays under user control

- A plan can use up to three simultaneous or sequential goals. A main model proposes a plan on request. The user reviews the routes for the next turn. This is a bounded workflow. It does not keep a persistent autonomous project queue. Provider limits and [local budgets](budgets.md) are separate. A tab must stay open for automatic resumption.
- [Permission modes](browser-workspace.md) scope local reads, pipelines and file creation. Website access, sensitive writes, native permissions and changing remote destinations remain separate decisions.
- [Skills and agent packages](agent-import.md) provide reviewed templates and supported configuration. Foreign code hooks do not run automatically. Learning creates editable skills. It does not fine-tune weights. The prompt composition is documented in [prompt design](prompt-design.md). No comparative benchmark establishes a best prompt.
- Android actions require the relevant OS permissions. On iOS, [WebDriverAgent and LiveContainer integration](ios-lab.md) requires a signed runner or installed host respectively. The unsigned IPA cannot provision those components. Neither a jailbreak nor a background service guarantees uninterrupted access.
- API keys can move only between eligible profiles after review. CLI login state, device privileges, downloaded GGUF and speech weights remain local. Browser data can be evicted. Keep backups.

## Packaging

Download the Desktop distribution artifacts and both iOS Actions artifacts from a matching application revision. Extract the outer Actions wrappers and preserve both Xcode archive ZIPs. Build the Windows host, both Linux musl binaries and Android APK locally. Run `python tools/release_apps.py path/to/desktop path/to/ios` with Python 3.11 or later. Review the 12 app files under `dist/0.5.0` and publish their digests in release notes. The legacy developer bundle script writes to a separate development directory.
