# Mygent 0.6.0 verification and limits

[Cross-platform checks](https://github.com/Clawz1N1N/Mygent/actions/runs/50095376969) · [Desktop Chromium](https://github.com/Clawz1N1N/Mygent/actions/runs/50095377853) · [Desktop packages](https://github.com/Clawz1N1N/Mygent/actions/runs/50095377495) · [Pages](https://github.com/Clawz1N1N/Mygent/actions/runs/50093298589)

## What the checks exercise

| Area | Evidence and scope |
| --- | --- |
| Desktop | The [Electron test](../tools/desktop-test.mjs) opens the real shell with a disposable profile, loads a local website, clicks in a background tab, checks that a read-only frame appears, opens a personal tab, pauses for manual sign-in, resumes and closes the tab. This runs separately from the web suite. The test supplies an extracted, verified runtime. It does not install an MSI, mount a DMG or sign in to third-party websites. |
| Web | Playwright loaded the published site with 113 cached shell resources, disconnected, ran a local command and reopened the app. An interrupted cache download retries independently. The local suite also uses a GGUF and recorded audio through a simulated microphone. CI may skip those fixtures. |
| Browser extensions | Disposable Chromium and Firefox sessions exercised popup controls, background actions, pausing and revocation with test permissions in place of the toolbar gesture. The Firefox temporary extension needs to be reloaded after restart. No store publication or signature is implied. |
| Accounts | A real signed-in Codex profile on Windows returned nine visible model IDs at test time. An isolated Pages client paired through an approved local window, checked the account and disconnected. The separate clean Mygent profile reported that login was needed. This did not consume a generation request or test a fresh user login. |
| Provider packages | Official Windows archives for Codex, Claude Code and Antigravity were supplied locally to the private installer. It checked the expected digests, extracted the tools and ran their version commands. Claude Code and Antigravity were checked for sign-in status. Copilot and new OAuth grants need independent account testing. The Claude plugin launches the official CLI for interactive work. |
| Plugin imports | The [import check](../tools/check-agent-import.mjs) installed five pinned public templates from local copies in the web app, reloaded the page and inserted each into a draft. The samples cover Claude Code, Codex, OpenCode, Hermes and Superpowers. Foreign hooks and arbitrary programs are never activated by importing templates. |
| Learning | Skill learning is opt-in. A helpful response can become an editable draft. Review, activate, revise, undo or delete it locally. The model weights remain unchanged. |
| Connections | Tests cover a browser WebRTC channel, project files, a binary, a plugin and a reviewed handoff. Three-client tests also simulate connected peers for forwarding. Direct connectivity across arbitrary networks is not guaranteed. Local model weights stay on their device. |
| Mobile | Android uses a debug APK. The iOS simulator and device builds include Mygent and its Live Activity extension. The [lab launcher](ios-lab.md) requires macOS, Xcode and a prepared simulator or trusted phone. A physical device needs signing. LiveContainer installation requires a separate installer and approval. |

## Remaining hardware checks

A local Windows test environment exited before Electron initialized. The same shell is tested on clean hosted machines. The standalone web host remains available with `mygent serve`. First-run downloads, the Flatpak portal, installed-app updates, mobile power management, native microphones, signing and real-device automation need testing on the intended systems. See [desktop installation](desktop-distribution.md) for the runtime and offline setup. The portable updater verifies the digest of a release from this repository. Independent code signing, distribution store review and an external cryptographic audit are outside these checks.
