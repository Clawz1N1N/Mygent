# Verifying the development build

This checklist covers the desktop and account changes after 0.6.0 was withdrawn. An Actions artifact is a candidate for testing. Passing the automated suite alone does not qualify an installer for publication.

## Account paths

* On a workstation with an authorized subscription, run `node tools/check-live-subscriptions.mjs codex` and repeat for `antigravity`. These checks use the actual provider processes. They print login state, model count and quota window count. Adding `--send-one` consumes subscription quota and checks a single short answer. Keep this manual check out of public CI.
* Open **Settings → Models → OAuth**. Connect a signed-in account, compare the current quotas with the provider, and confirm the model list matches that account. For another ChatGPT account, select **Add account**. The official login flow must finish in its own profile. Disable one model, refresh the catalog and restart. Check that a disabled model stays disabled on its account and remains available to other accounts.
* Windows may deny the app access to a system-managed Codex home. A working developer CLI does not prove desktop access. Use a separate private login if the existing profile is locked. Never copy authentication files. When the option is explicitly enabled, the Windows test below tries the existing login only.
* Test pairing from the published site in a clean browser profile. Only the operator at the local popup can choose the system or private profile. Confirm that closing the popup stops access. Connect Antigravity at the same time. Confirm closing either popup disconnects only that subscription. The hosted app uses one approved connection per provider at a time.

## Windows

Build the fallback first with `./apps/desktop/fallback/build.ps1`, set `MYGENT_WINDOWS_FALLBACK` to its absolute output directory and compile the Rust host. Run `node apps/desktop/fallback/test.mjs path/to/MygentView.exe path/to/electron.exe` for the hidden WebView2 test with a loopback fixture and isolated application data. Set `MYGENT_CHECK_ACCOUNTS=1` only on an authorized workstation for the additional signed-in account checks. No prompts are sent by this UI test.

Check both a first launch and a second launch offline, from a portable EXE and an MSI installation. Verify the folder selection, four shortcut combinations, cancellation, repair and uninstall. Test background interaction, manual login, revocation, independent tabs and stopping an active task. Check for unexpected terminal windows and visible errors in an interactive Windows session.

## Design and platform references

* [cc-haha desktop](https://github.com/NanmiCoder/cc-haha/tree/34e79af4036fe6c433a342b66017fdcacaafdd37/desktop) separates the browser bar, tab controls and agent overlay. Mygent uses its own components for navigation, handoff and account selection.
* [Appium WebDriverAgent](https://github.com/appium/appium-ios/tree/532b093ce86376ad0130d225a8a122171564b38e/packages/webdriveragent) hosts its session and element cache under XCTest. A normal iOS application cannot grant itself cross-application XCTest privileges.
* [LiveContainer](https://github.com/LiveContainer/LiveContainer/tree/e370a92dfc03ce109ebce00ed4a7cfc64ad1c801) manages separate guest app profiles. Mygent's built-in WebKit guest handles web content with a private store and per-origin control. It does not execute native IPA guests. The existing native integrations still require the corresponding external components.

Verify the iOS app on a physical device before claiming native guest support. Test loss of access after a site change, backgrounding and closing the guest, plus denial of stale target IDs. On Android verify microphone input, notifications and device-specific foreground behavior on actual devices. Run desktop tests separately on each supported OS.
