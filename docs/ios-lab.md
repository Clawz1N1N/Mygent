# iOS test lab

## Built into Mygent

Open **iOS test lab → Open IPA library & UI inspector** in the iPhone or iPad app. Everything in this sheet runs in the Mygent process. No WDA runner, separate guest host, network or Mac is needed to use the sheet.

* **Import IPA as a new profile** copies one app package (up to 2 GiB) from Files. GuestKit reads the top-level app's binary or XML Info.plist, checks its CRC and requires its executable entry. The library displays the app ID, version, minimum OS and whether signing resources exist. This does not authenticate the publisher or verify a signature. Only the bounded plist is decompressed in memory.
* Importing the same IPA twice creates two profiles. Each holds the original archive and its own test files (up to 128 MiB per file) in private Application Support storage excluded from backup. Select a profile to add or export files, export its original IPA, or delete that copy and its test files after confirmation. These files belong to Mygent. Imported apps cannot read or run them.
* **Native UI inspector → List controls** discovers UIKit buttons in the library by accessibility ID. Edit a script up to 16 KiB and choose **Run checks**. Each line contains one of `find`, `enabled`, `disabled`, `selected`, `absent` or `tap` followed by an exact ID. The driver re-resolves each target after updates, stops on failure and permits taps only on marked navigation, refresh and detail controls. File pickers, deletion and confirmation prompts stay under manual control.
* **Allow reviewed library checks from verified coordinators** temporarily selects the native sheet for peer requests. This choice expires after 15 minutes and is exclusive with checks of external apps. The coordinator can supply only a goal. Choose up to four read-only assertions on this device, review them in Mygent's native sheet and choose **Run & share** or **Cancel**. Only the assertion type and pass/fail result are shared. No file names, profile IDs, screenshots or taps are available to the coordinator.

The built-in tools implement a subset of package management and UI testing. They do not include upstream runtimes. [WDA](https://github.com/appium/appium-ios/tree/532b093ce86376ad0130d225a8a122171564b38e/packages/webdriveragent) starts its automation server in an XCTest runner. An ordinary iOS application lacks that runner's control over other apps. [LiveContainer](https://github.com/LiveContainer/LiveContainer/tree/3.8.0) separates guest packages from data containers and has its own specialized guest loader. Public APIs for a standard signed iOS app do not provide a general-purpose native IPA loader. Mygent keeps imported executables as data.

GuestKit links [ZIPFoundation 0.9.21](https://github.com/weichsel/ZIPFoundation/tree/0.9.21) via Swift Package Manager at build time. Run `swift test --package-path apps/ios/GuestKit` on macOS for the ZIP, plist, storage and action tests. To check the native controls on an iPhone or simulator, run the prefilled plan, import a test IPA, then run `tap library.details` followed on the next line by `selected library.details` with the details initially collapsed. Check that `tap library.delete` fails without displaying a deletion dialog.

## Optional external tools

[WebDriverAgentPlugin](../apps/ios/Sources/WebDriverAgentPlugin.swift) talks to a dedicated XCTest runner and [LiveContainerPlugin](../apps/ios/Sources/LiveContainerPlugin.swift) selects a guest already installed in LiveContainer. A signed WDA runner can test an ordinary development build with **no LiveContainer installed**.

## Test a linked guest in Rune on iOS

1. Import your own development IPA and link its installed LiveContainer guest to the library profile. Choose **Test guest in LiveContainer**. Use **Test installed build** only for a separate app installed directly on iOS.
2. Enter the signed **host** bundle ID of your LiveContainer installation. Use a unique accessibility ID from the guest as the marker. It must be visible at launch and before each tap. Choose a marker specific to your test profile if you need to distinguish several accounts. An ID cannot authenticate the guest.
3. Enter at least two steps and review the host, guest, data folder, marker and actions. The native controller passes the validated guest launch link through [WDA's initialUrl capability](https://github.com/appium/appium-ios/blob/532b093ce86376ad0130d225a8a122171564b38e/packages/webdriveragent/WebDriverAgentLib/Commands/FBSessionCommands.m). The runner opens it in the named host. Mygent never accepts arbitrary deep links from a model or a remote peer.
4. Mygent checks the reported foreground bundle and waits up to six seconds for a unique, visible marker. Loss of the marker before a tap aborts further actions. If the host presents its launcher, requests a relaunch, changes the reported bundle, or hides guest accessibility controls, inspect the guest manually. The client never retries a tap. The iOS session budget is 21 seconds. Results stay on the device until you choose to share them.
5. The review shows the longest measured step and its duration, including a failed assertion if it returned a time. Ties use the earliest step. Unconfirmed steps have no timing. **Add numeric summary to chat draft** copies only the verdict, counts, plan origin, target type and timing into the originating chat. Review the draft before sending.

This route requires an installed LiveContainer guest and a compatible signed WDA runner. It cannot load IPA code in the Mygent process.

## Connect to an existing signed runner

Use **Check runner** on the test device. Mygent connects to the fixed loopback address `127.0.0.1:8100`. The result shows iOS version and round-trip latency. A normal approved action or batch starts a fresh session, runs once and releases the session. If cleanup fails, choose **Check runner → End interrupted session**. This only ends a matching session created in this instance of Mygent. The ID stays in memory. Restart the dedicated runner yourself if Mygent was terminated or another client owns the session.

For a Mac controlling an iPhone with WebDriverAgent already running, connect the trusted device by USB. With Python 3, iproxy and Node.js installed, run the following command from the source root. Use the local Mygent page's port, either 17347, 17349 or 17350.

```sh
python3 apps/ios/start_lab.py --attach --device "$DEVICE_UDID" --mac-target "$TEST_BUNDLE_ID" --port 17347
```

The launcher forwards only the selected USB device to loopback, verifies that the runner is idle and opens the paired Mac helper on 17351. Enter its temporary pairing code in Mygent. This path skips source downloads, signing, builds and installation. End the test before stopping the helper. The existing runner stays on the device.

## Start Mygent and WebDriverAgent together

On macOS with Xcode, XcodeGen, Python 3 and Git installed, use one command for your target.

```sh
python3 apps/ios/start_lab.py --simulator "$SIMULATOR_UDID"
python3 apps/ios/start_lab.py --device "$DEVICE_UDID" --team "$TEAM_ID" --bundle-id "$APP_ID"
```

Use a booted simulator or a trusted device with Developer Mode and valid development signing. The launcher prepares the runner, starts the lab and stays open. Use `--runner-only` to keep an installed Mygent. Add `--mac-target` with a test bundle ID to start the Node helper. Physical device forwarding also needs iproxy. End the test session before closing the launcher.

For LiveContainer, the iOS plugin can open the official installation guide or request installation through SideStore or AltStore after confirmation. Verify the source and finish signing in your chosen installer. In **Choose IPA for LiveContainer**, select an imported profile. Choose **Open IPA in…** and select LiveContainer from the system menu to hand off a copy of the original IPA. If it does not appear, export to Files and use LiveContainer's own import menu. Verify the package and finish installation there, then save its launch link in Mygent. Guest launch requires a configured guest. Mygent does not embed another signed application or turn a normal app into an XCTest runner.

## Download an iOS build

Open [Cross-platform tests](https://github.com/Clawz1N1N/Mygent/actions/workflows/check.yml) and choose the run for your commit. Each iOS artifact has a second ZIP inside the download to preserve executable permissions and the bundle structure. Expand both on macOS. Both products include the MygentActivity extension and bundled web client.

* **mygent-ios-simulator-unsigned** contains a Debug `Mygent.app`. With an iOS 18 or newer compatible simulator booted, run `xcrun simctl install booted Mygent.app`, then `xcrun simctl launch booted local.mygent.app`.
* **mygent-ios-device-unsigned** contains a Release `Mygent.xcarchive` for arm64. Installation on an iPhone or iPad requires signing the extension and containing application with valid provisioning profiles. For a personal development build, generate the Xcode project from this commit, select your team on both targets, assign unique bundle IDs with the widget ID prefixed by the app ID, and use Xcode to run on your paired device.

These artifacts are produced after compilation and may be available while other tests are still running. Check the complete workflow result before you use a build. WebDriverAgent still requires its own signed runner.

## Verify a local action

For **Tap once**, **Swipe** and **Type text**, you can enter the accessibility ID you expect to be visible and enabled afterwards. Inspect both targets during review. The native iOS client and the paired Mac helper check the result in the same dedicated WDA session. Only observation repeats for approximately five seconds. A single visible and enabled match passes, even if it was already present. A foreground or runner change makes the result uncertain. Inspect the target before retrying.

## Run a fast batch

Choose **Run fast batch** in the iOS test lab. Select at least two local steps (16 KiB review budget) and review the exact target before starting. Use a single accessibility ID with ASCII letters, digits, underscores, dots or hyphens for each step. Follow every gesture with an assertion. For an installed app or a linked LiveContainer guest, use `doubleTap`, `twoFingerTap` or `longPress` for a context menu, zoom or another interaction supported by the app. Each gesture uses one [element-scoped WDA request](https://github.com/appium/appium-ios/blob/532b093ce86376ad0130d225a8a122171564b38e/packages/webdriveragent/WebDriverAgentLib/Commands/FBElementCommands.m). A long press lasts 0.8 seconds. Place `ready` immediately before the gesture with the same accessibility ID to cancel it if the control moved. Inspect the screen after an interrupted gesture. A tap needs a unique, visible, enabled control and fires once. A missing or disabled tap target stops the batch. Only observations retry, with backoff starting at 16 ms for up to about 2.5 seconds. Ambiguous IDs stop immediately. The result shows milliseconds for each attempted step.

The phone creates a dedicated session per approved batch. The Mac uses the already active session. Neither path captures screenshots during a batch. **Stop batch** cancels pending steps. An action already submitted can still complete. Inspect the target before retrying. Remote requests for a WDA check remain read-only.

The design adapts target scoping and change-aware observation from [Freefall at 67d3757](https://github.com/walidboulanouar/freefall/tree/67d375713405aab12cea4bc5eadab121d822af71). For a [linked scene](../apps/ios/LinkedGuests.md), choose **Freefall · Choose linked app**. This runs a GuestKit batch locally without contacting the WDA runner. Testing a separate installed app uses the signed external XCTest runner. Actual timings depend on the device and the tested app.

## Review a paired agent’s test request

1. Set up the dedicated signed runner following one of the workflows below. On the iPhone, enter the bundle ID of your own development build **before** choosing **Check runner**. On the Mac, use the helper's pairing code, check the target and select **Start test**. The Mac helper owns that session until you end it.
2. Enable **Allow reviewed iOS checks from verified coordinators** in the lab and **Allow reviewed app checks on this device** in the connection settings. Pair with the coordinator and verify both devices. Close the settings dialog and keep Mygent visible. Lab consent lasts 15 minutes on this client. Changing the target or code, ending a test, leaving the page or a runner error revokes consent.
3. Read the requested goal as untrusted text. Only the local operator chooses the app, accessibility IDs and assertions. Each request accepts one to four assertions. Visible, enabled, disabled and selected each require a unique match. The other choices check for exactly one match or zero matches.
4. Decline or run the checks. The iPhone asks you to confirm again before it launches or activates the approved build. Each lookup checks the current WDA session and foreground app before and after reading the UI. A transition between these checks is still possible. The paired operation cannot tap, enter text, capture the screen or read field values. Review the report before sharing it with the coordinator and its models. Only the assertion order, types and pass/fail outcomes appear in the report. The accessibility IDs stay on the test client.

**Stop here** cancels the review or outstanding checks. An already submitted operation may finish. On the phone, Mygent attempts to close its temporary session even after cancellation. iOS can suspend the app or delay stop delivery. Return to Mygent and inspect the runner if interrupted. The Mac keeps its manually started session open. Use **Check runner** again if necessary, then **End test**. Neither workflow requires a publicly exposed WDA endpoint.

## Open a project folder from Files

In the native Mygent app use **+ → Open editable folder** or **Files and terminal → Open folder**. Choose a dedicated, locally downloaded directory in Files. The native picker requests in-place access through the file provider. Cloud-only files, unsupported providers, links and special files may be unavailable. The editor and reviewed Agent commands work on UTF-8 text files up to 1 MiB. The list supports up to 2,000 entries per folder. A save checks for conflicting edits and reads back the result. A simultaneous change by another app can still race the write. Use a separate copy of important data.

**Export** opens the Files save picker. **Project files** returns to private storage and releases the previous folder selection. A new selection replaces the earlier grant. Mygent holds the selected URL in memory and uses security-scoped access for the duration of a coordinated operation. No bookmark is written to disk. Reopen the folder after a restart. The grant, paths and file contents are excluded from workspace sync unless you explicitly share content.

## Test directly on the iPhone or simulator

This experimental route requires Xcode to launch the runner. It uses no USB proxy or Node server. The [Mac workflow](#run-a-test-from-a-mac) is more reliable for longer tests because moving another app to the foreground can suspend Mygent.

1. Use a dedicated test device, Apple development signing and your own installed test app. Generate the Mygent project and a workspace with the two independent Xcode projects. From the repo root run

   ```sh
   (cd apps/ios && xcodegen generate --spec project.yml)
   python3 apps/ios/prepare_wda.py "$HOME/MygentLab" --with-mygent
   open "$HOME/MygentLab/MygentLab.xcworkspace"
   ```

2. Review the downloaded runner and check that its scheme uses loopback. Install Mygent and start the signed **WebDriverAgentRunner** using **Product → Test** as described below. Leave Xcode running. Return to the installed Mygent app on the same device and open **Devices → iOS test lab**. Select **Check runner**. This requires an idle local runner on port 8100.
3. Enter your test app bundle identifier. Every step asks for native confirmation, opens one session, checks the foreground app, attempts the reviewed operation, then attempts to reactivate Mygent and end the session. A short iOS background task requests time for that single step. The OS can deny or expire it. If the app stays in the foreground, manually return to Mygent. After a timeout check what happened before retrying, and restart the runner from Xcode if the session remains open.
4. **Find element**, **Tap once**, **Swipe** and **Type text** require exactly one matching accessibility ID. A swipe acts on the selected element. Text input accepts only a single line of up to 128 UTF-8 bytes and checks for standard non-secure text fields, search fields or text views. Use public test data only. **Screenshot** returns a local JPEG preview with a maximum edge of 1600 pixels. Use **Open in Screen** to review it before separately approving any visual model request. Suggestions never run automatically on the phone.
5. Stop the Xcode test when finished. The on-device WDA service has no client authentication. Use an isolated test device without untrusted apps or pages and never expose the port on a network.

## Run a test from a Mac

1. Use a dedicated simulator or your own USB-connected test phone with a trusted Mac, compatible Xcode, Git, Python 3.10+ and Node 22+. Follow [Apple’s development device setup](https://developer.apple.com/documentation/xcode/running-your-app-in-simulator-or-on-a-device), including pairing, Developer Mode and development signing when required. Build and install your test app first. Use its actual bundle identifier. The Mygent project is described in [Mobile runtime](runtime-mobile.md).
2. From the repository root run `python3 apps/ios/prepare_wda.py "$HOME/Mygent-WDA"` with a **new** directory. This fetches Appium revision `532b093ce86376ad0130d225a8a122171564b38e`, checks the revision, and sets the runner’s Xcode scheme to `USE_IP=127.0.0.1` and `USE_PORT=8100`. Review the downloaded code and these settings before running it.
3. Open the printed project in Xcode. For hardware, select your development team and a unique runner bundle identifier under Signing & Capabilities. Select **WebDriverAgentRunner**, the test device and **Product → Test**. Leave the test running. For a physical device forward local port 8100 to the device over USB, for example with [iproxy](https://github.com/libimobiledevice/libusbmuxd) using `iproxy -l 127.0.0.1 -u YOUR_UDID 8100:8100`. A simulator uses the Mac loopback directly. Verify `curl http://127.0.0.1:8100/status` returns a ready WDA instance with a null session ID.
4. Start the local Mygent web host with `node tools/control-host.mjs`. In a separate terminal run `node apps/ios/lab.mjs local.mygent.app http://127.0.0.1:17350` with your target bundle ID and the exact trusted local Mygent origin. Only the terminal chooses the test app. The helper listens at `127.0.0.1:17351`.
5. Open Mygent at that origin. In **iOS test lab**, enter the pairing code printed by the helper. Choose **Check runner**, review the displayed target, then **Start test**. Enter an accessibility identifier from your test app. **Find element** requires exactly one match. **Tap once** asks for confirmation and looks up the element again. **Screenshot** asks separately and can include system overlays or notifications. Hide sensitive information first. Use **Clear preview** to remove the displayed image.
6. Choose **End test** before stopping the helper, USB forwarder and Xcode test. A page reload can reconnect with the same code and **Check runner**. If the helper was killed with an active session, stop and restart the dedicated Xcode test. The helper refuses to take over another session.

Keep the Mac and test device isolated from untrusted apps and web content. WDA itself exposes a powerful, unauthenticated HTTP service. The pairing code protects only the Mygent helper. Never expose either endpoint to a network. WDA session creation can tear down a competing session, so use an exclusive runner even with the busy check. Foreground checks around captures and before taps reduce race risk but cannot prevent a screen transition. The helper does not persist screenshots or send them to a model. A launch requests `forceAppLaunch=false` and ending a test requests that WDA leave the app running.

Both clients check the runner after ending a test. A successful response to the close request alone does not establish that the runner is idle. If the same session remains active, inspect the device and retry **End test** on the Mac or use **Check runner → End interrupted session** on the iPhone. Neither client replays the test during recovery.

## Optional LiveContainer handoff on iPhone or iPad

**Save guest locally** stores up to 24 guest and data container name pairs in the app's local web storage. The original URL and guest files are excluded. Selecting a saved item only fills the form. Each launch still asks for native confirmation. **Forget saved guest** removes the shortcut without modifying the guest.

In the native Mygent iOS app, choose **Check LiveContainer**. If no handler is installed, **Official setup guide** opens the upstream installation instructions after a native confirmation. Paste a trusted guest's launch link and choose **Read launch link**, or enter the .app filename and optionally its data container name. Choose **Open guest** and review both fields in the native prompt. The bridge constructs a fresh `livecontainer://livecontainer-launch?bundle-name=Example.app` link with an optional `container-folder-name` query item. It rejects duplicate fields, paths, forwarded URLs and install commands. The native confirmation checks the names again. iOS cannot verify which app registered the scheme or whether the guest launched.

In Rune, open **Device tools → IPA library and LiveContainer**. Select a profile and choose **Link installed guest**. Verify the suggested package filename against the installed guest and specify a data folder, or paste a LiveContainer launch link. A pasted link supplies both fields. Each profile remembers its own local target. **Launch in LiveContainer** confirms the name and folder before opening the app. **Edit guest link → Unlink** removes only that association. When no handler is detected, the library offers setup instructions and any supported installers detected on this device.

**Test installed build** opens the WebDriverAgent editor with the selected bundle ID. Review the installed build separately. An imported archive may be a different version. The [LiveContainer project documentation](https://livecontainer.github.io/docs/intro) covers its independent distribution and supported devices. A guest lives inside LiveContainer. Its filename cannot be used as the installed bundle ID of a standalone app for WDA. Mygent does not install, load or re-sign guest code.

## Source review and verification

- The [Appium WDA repository](https://github.com/appium/WebDriverAgent#readme) points to the [current test project](https://github.com/appium/appium-ios/tree/532b093ce86376ad0130d225a8a122171564b38e/packages/webdriveragent). See the [session implementation](https://github.com/appium/appium-ios/blob/532b093ce86376ad0130d225a8a122171564b38e/packages/webdriveragent/WebDriverAgentLib/Commands/FBSessionCommands.m), [element lookup](https://github.com/appium/appium-ios/blob/532b093ce86376ad0130d225a8a122171564b38e/packages/webdriveragent/WebDriverAgentLib/Commands/FBFindElementCommands.m), [other command handlers](https://github.com/appium/appium-ios/tree/532b093ce86376ad0130d225a8a122171564b38e/packages/webdriveragent/WebDriverAgentLib/Commands) and [BSD license](https://github.com/appium/appium-ios/blob/532b093ce86376ad0130d225a8a122171564b38e/packages/webdriveragent/LICENSE).
- LiveContainer’s [launch link generator](https://github.com/LiveContainer/LiveContainer/blob/5c4900e1f20d802c043646f55c93c66dcd131db0/LiveContainerSwiftUI/Views/AppList/LCAppBanner/LCAppBannerViewController.swift) and [URL handler](https://github.com/LiveContainer/LiveContainer/blob/5c4900e1f20d802c043646f55c93c66dcd131db0/LiveContainerSwiftUI/Views/AppList/LCAppListView.swift) define the handoff. It is [AGPLv3 licensed](https://github.com/LiveContainer/LiveContainer/blob/5c4900e1f20d802c043646f55c93c66dcd131db0/LICENSE). Neither upstream codebase is bundled.
- `node --test tests/ios-lab.mjs` exercises the real HTTP helper with controlled WDA responses. For device acceptance verify both the absent-handler and cancellation cases on iOS, repeat with a trusted guest, and exercise each WDA control with a dedicated signed test app. A physical-device run is still pending.

### Check a native iOS switch

In **Device tests** or a linked LiveContainer guest, use an accessibility ID from your test target. Use `on` and `off` for a switch. Accessibility selection is a separate state. To request a change, follow `turnOn` with `on`, or `turnOff` with `off`, using the same ID.

```text
ready PreviewMode
turnOn PreviewMode
on PreviewMode
```

The runner checks the element type before reading the binary switch value. An already matching switch skips the tap. Every state change still needs a fresh observation of the same WDA element reference. A replacement interrupts verification even if it has the same accessibility ID. Inspect the guest before retrying. Custom controls that do not expose `XCUIElementTypeSwitch` cannot use these commands.
