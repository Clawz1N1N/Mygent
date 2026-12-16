# Mygent 0.4.0 · capabilities and limits

## Updates

Choose **Settings → General**. A check starts only when requested. Finish active work first. Back up important data and close other clients before changing versions. Keep using the same browser profile and origin for local history.

| Client | Delivery and installation |
|---|---|
| GitHub Pages and self-hosted PWA | The browser checks the service worker at the current origin. A new worker stages the offline assets. **Update and reload** saves the composer and switches to the staged version. Live links and tab-only credentials end on reload. A failed download leaves the previous cache available. |
| Windows, Linux and macOS | The local desktop host checks the latest GitHub release for the running architecture. Inspect the asset and digest, then explicitly request installation. Restart manually. File permissions, the available system tools and platform signing policy can prevent replacement. |
| Android | Android verifies that the APK belongs to the same app and signing identity. Use the APK from the official release for consistent signing. A locally built or CI-signed APK can use a different key. Installation requires Android's approval, including permission to install from this source. |
| iOS and iPadOS | The native client opens the official release. Use a matching development team, signing profile and app identifier for app and widget. Unsigned archives cannot install themselves. The browser version can use the web update flow. |

The desktop and Android channels use the public GitHub Releases API, not the contents of arbitrary branches. A SHA-256 from the release verifies downloaded bytes against the publisher's metadata. It is not a separate signature from an independent authority. Versions before 0.4.0 require the initial manual upgrade. GitHub rate limits and connectivity affect update checks. Model downloads do not form part of an app update.

## Requests and supported scope

| Area | Available behavior and boundaries |
|---|---|
| Conversations | Chat and project history, selected project excerpts, notes, opt-in learning drafts, message metadata, local compaction and undo. Quoting supports up to six selected excerpts totaling 12,000 characters. Side chats share project settings and eligible memory, with separate message history. Source links are local and can stop working after deletion or export. |
| Instructions | The host supplies a base policy, selected context, enabled prompt contributions and mode-specific tool contracts. The planner describes only advertised operations. Imported instructions cannot grant tool permissions. User-owned skill files are preserved. |
| Plugin compatibility | [Plugin Studio](plugin-studio/SKILL.md) and [agent package imports](agent-import.md) support reviewed templates and a restricted Wasm interface. Native platform bridges need a compatible host build. Unrelated runtime APIs and arbitrary external hooks are not emulated. |
| Models | Local inference, a [Hub catalog](catalog.md), [speech input](speech.md), API discovery and manual overrides. A local dispatcher can choose roles and recovery. Browser memory, supported model architectures and CORS limit use. |
| Accounts | CLI-backed Codex and Antigravity, optional Copilot SDK, OpenRouter authorization and direct APIs. The consumer Claude subscription cannot be imported. Quota information depends on provider support. Only approved fallback destinations receive a retried request. |
| Orchestration | Main coordinator, approved clients, paired workers and [separate controls](live-workspace.md) for the turn and the current step. Ordered routes are limited to eight reviewed operations. Some tasks need a human on the destination. |
| Sync | Verified WebRTC or the optional pinned local bridge. Review portable workspace copies, selected files and builds. Local models and speech weights stay local. A manually supplied API key can be shared separately. OAuth tokens, permission grants and arbitrary device identities are not cloned. No relay means some networks cannot form a direct route. |
| Tools | [Reviewed MCP](runtime-mcp.md), folder access, limited browser commands, desktop frame actions and platform-specific mobile checks. The browser cannot launch arbitrary native commands. Automated Android tests are scoped to approved development apps. iOS testing needs a signed runner. LiveContainer remains an external app. |
| Continuity | [Encrypted backups](runtime-cloud.md), task notifications, optional Telegram alerts and active-device controls. Schedules need a live client. Android and iOS control suspension, user dismissal and notification delivery. Root or Shizuku access does not provide guaranteed background execution. |

## Verification

See [cross-platform jobs](https://github.com/Clawz1N1N/Mygent/actions/workflows/check.yml) and [deployment history](https://github.com/Clawz1N1N/Mygent/actions/workflows/pages.yml). The suite uses isolated browser profiles and controlled provider responses. A successful build does not certify external subscriptions, cloud permissions, vendor-specific battery behavior or operation on a physical phone. Use the [build guide](build-targets.md) for platform prerequisites.
