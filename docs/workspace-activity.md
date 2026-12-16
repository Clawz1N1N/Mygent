# Workspace and device controls

This document covers the development sources. Release 0.3.0 predates these changes. The generated offline cache and platform packages require a later build. No test run accompanies this branch.

## Messages and commands

**Settings → General → Save unsent messages** keeps text and mode for each chat, for each project's next chat and for the main new-chat composer. The browser stores drafts as plaintext. Turning storage off removes the saved drafts and leaves new drafts in the open tab. Clear message drafts removes composer drafts. Plugin Studio has its own local drafts. Neither kind is in the portable profile, automatic cloud backup or live transcript. Files, permissions, keys and peer destinations are never restored from composer drafts.

Use **+** to select files, attach a folder for read-only access, open an editable folder where supported, invoke Computer use, open the editor, review the context summary, start Plugin Studio or manage tools. A folder remains local. Agent mode offers reviewed actions. The browser command interpreter supports its own [limited command set](browser-workspace.md). It cannot run a system shell or install native software. A user-approved summary affects subsequent model requests. Select **Use full history** to undo it.

Hover over a workspace row for a preview. Click the row to pin or close its list, use the adjacent button to open management, or press Escape to dismiss the list. The list scrolls vertically.

## Plugins

Choose **Plugin Studio** as the composer mode or use `/plugin` followed by a description. The editor is also under **+**. The [authoring skill](plugin-studio/SKILL.md) forms part of the generation prompt. The editor can save up to 16 local recipes and export JSON. Review the generated package before installation. Skill, command and agent recipes are text templates. The constrained transform compiler emits a length-preserving ASCII transform as ABI 1 WebAssembly. A recipe cannot grant native privileges. Review prompt extensions independently after installing or replacing a package.

The [package importer](agent-import.md) handles supported text and configuration files. A foreign runtime, native hook or shell extension cannot be loaded as a general Mygent module. The [MCP client](runtime-mcp.md) offers approved tools to Agent mode with revocable, time-limited grants.

## Tasks on multiple devices

See [Working across devices](live-workspace.md) for the coordinator, step controls, receipts and example. For a running task, an in-app status stays visible with cancellation controls. **Settings → General → Task notifications** opts in to OS notices. Observer updates and reply excerpts are separate preferences. Reply excerpts may appear on the lock screen. A permission denial never blocks in-app controls. Mobile foreground services, system notification visibility, cancellation latency and app suspension remain subject to OS policy.

- [Android setup](../apps/android/README.md) and [approved Android checks](android-test-actions.md)
- [iOS Live Activities](../apps/ios/Activity.md) and [WebDriverAgent and LiveContainer](ios-lab.md)
- [Desktop visual checks](desktop-test.md), [direct file transfer](peer-files.md) and [encrypted backups](runtime-cloud.md)

A verified peer can request a narrowly scoped, locally approved test. It cannot choose the target app, supply native commands or receive a raw screenshot through this protocol. Transferring a build artifact does not run it. The iOS app uses a signed WDA runner. LiveContainer is separately installed. Only the host plugins are included.

## Subscription host

Use a trusted desktop and run `node tools/subscriptions.mjs`. Open [the loopback client](http://127.0.0.1:17349/) on that computer. The static GitHub Pages client cannot start local CLI programs. Use **Settings → Models → OAuth** to sign in. The provider controls billing, limits, model availability and the account's authorization.

- For Codex, install the official CLI. For additional accounts start `node tools/subscriptions.mjs profiles.json` with a private mapping of short profile IDs to separate existing Codex home directories. Select the profile before signing in.
- Antigravity uses the local official agy CLI. Opting in to a particular model requires a model ID the installed CLI supports.
- For the optional GitHub Copilot adapter, install the locked dependencies with `npm ci --prefix tools/copilot --ignore-scripts`. The adapter currently targets the deprecated GitHub SDK 1.0.34. Migration to the Microsoft SDK and a real account sign-in remain unverified. The adapter requests a browser login, obtains available quota windows and uses a separate SDK directory. It does not export the provider's credentials into the chat.
- The Anthropic API connector uses API billing. Consumer Claude sessions are not imported.

Only enable fallback destinations you trust to receive the same task and history. Stopping a local turn cannot reverse third-party billing or retract previously sent data.
