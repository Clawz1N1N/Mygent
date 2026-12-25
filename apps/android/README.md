# Mygent on Android

Android 12 or newer (API 31). The ARM64 Rune build runs on the Infinix HOT 12 Play NFC. For direct model sharing use **Model → ChatGPT, Antigravity or GitHub Copilot → Devices & shared models**. Both devices must verify the pairing code. [Rune device tests](../rune/README.md#android-device-tests).

## Pair with a computer

On the phone, tap **Chats → Devices → Create local network invitation**. The address is chosen using the local route. Select a manual address if the device uses a VPN or has several network adapters. Share the invitation privately. On the computer, open **Devices**, paste it and connect. Compare the entire verification code on both screens, then confirm each side. Pick a desktop model, choose **Share**, and select the matching **#** reference on the phone. The computer must remain connected.

The Android 12 test covered two separate sessions with Codex and Antigravity, a direct OpenCode Go catalog request, Microsoft Learn MCP discovery, importing and removing a disabled skill, browser search and back navigation. The test actions screen reported its accessibility service was off. The test did not grant accessibility, root, or Shizuku access.

## Task notifications

Turn on **Task notifications** in Mygent settings and grant the Android notification permission. Task alerts have their own switch. The **Background connection** switch governs the separate live device link. Neither switch enables the other.

- **Active tasks** shows the latest action on this device and a **Stop** action scoped to that task. The Stop button targets the same controller as the in-app control. A command that already ran cannot be undone by cancellation. Ongoing local work started from a visible app can keep its WebView host in a foreground service. Promotion can be denied by Android.
- **Other devices** shows updates when enabled. Swipe an observer notification away to suppress further updates for that observation. No foreground service is started for observation.
- Reply previews are optional. Turning them on puts text into the system notification service. Android can display it on the lock screen according to your privacy settings. Notifications request private visibility and local-only delivery.

A task ends its card on completion, page reload, opt-out or loss of the ten-minute activity lease. Android 14+ can allow a user to dismiss an ongoing notification. Mygent respects dismissal and force-stop. It does not restart the process or acquire a wake lock. The app declares the Android special-use service type for active, visible agent turns. Google Play distribution would require a separate declaration and review. See [Android foreground service types](https://developer.android.com/develop/background-work/services/fgs/service-types) and [Android 14 notification behavior](https://developer.android.com/about/versions/14/behavior-changes-all#non-dismissable-notifications).

## Files through the Android picker

**+ → Add folder** requests reviewed read-only agent access. The picker grants access to a folder, not to your entire device. The read-only adapter filters common credential and model filenames, including .env files, SSH directories and GGUF weights. Other files can contain secrets. Choose a dedicated folder and review requests.

**+ → Open editable folder** selects a writable tree. **Files and terminal → Open folder** also selects a writable tree, with agent access initially off. The file editor supports UTF-8 text up to 1 MiB, checks the prior contents and reads back the result. Another app or remote provider may still change a file during a write. Save a backup before important edits. Folder listings are limited to 2,000 entries, paths to 64 components and 1,024 characters. The native adapter refuses to delete directories because some providers implement directory deletion recursively.

Provider identifiers and content URIs remain in the native app. Active grants are referenced by temporary tokens and never enter device sync. Mygent does not request persistent access. Android and document providers can restrict system locations, reject write access or require a network connection for cloud files. See the [Storage Access Framework](https://developer.android.com/training/data-storage/shared/documents-files).

## Reviewed screenshot suggestions

In **Devices → Android → Computer Use → Test a debug app**, open **Suggest test steps from a screenshot**. Supply the exact view IDs from your own debug build and a test goal. Select an enabled model profile with image input. Press **Capture a test frame** and choose **Open in Mygent** from the Android preview. A preview expires after two minutes. The system screenshot picker can include unrelated apps or private information, so inspect every frame carefully.

**Suggest test** asks before sending this screenshot, the goal and those IDs to the selected provider. It never sends the list of installed apps, accessibility node contents or the local text field as extra context. A screenshot itself may contain visible text. Provider requests may be billed. No fallback account receives the frame.

The default draft is a single action targeting one of the exact IDs you supplied. The allowed operations are tap, scroll forward, scroll back, and replacement with pre-entered local test text. The model cannot set the text. Select **Choose test app** separately, review the target, then approve **Run once** in the Android banner or cancel. Only non-system debug launcher builds are eligible. Enable the optional service only for the test and disable it afterwards.

Enable **Draft a Freefall sequence** for a reviewed script of at least two steps. You can also enter a local script directly under **Freefall · Run a sequence**. Inspect all steps and choose **Review sequence in Android**. Each tap, long press or scroll requires an observation afterwards. The service reports per-step elapsed times and stops on the first failure.

Rune device tests support revealing and expanding controls by resource ID. Pair **showOnScreen** with **stable** on the same ID to reveal an enabled control already exposed in the accessibility tree. The service waits for the bounds to settle before another action. Use **expand** then **expanded** or **collapse** then **collapsed** with the same ID. Android 16 can report expansion state directly. When that state is unavailable, the service recognizes only an unambiguous inverse action. Unknown or partial state never passes the final check. An already satisfied control requires no input. A missing control, replacement or unsupported action stops the sequence without tapping a fallback location.

## Other device controls

- [Background device connections](../../docs/android-presence.md)
- [Testing your own development apps](../../docs/android-test-actions.md)

## Updating this Android installation

The Android client checks metadata on startup. Use **Settings → General** to retry. The bottom-left reminder opens release notes from the newest compatible stable version among the 50 most recent releases in the official Clawz1N1N/Mygent repository. The installer rechecks the selected tag and digest before asking to download. Pre-releases and drafts are excluded.

The updater requires the exact Android release asset, its announced byte count and SHA-256 digest. It also checks the archived package ID, version name, increasing version code and the signing certificate against this installation. A local APK built with another key, including a one-off CI signing key, cannot replace an existing installation. Keep the original signing key private and back up user data before changing distribution channels.

After verification, finish pending tasks, choose **Open installer**, and confirm the Android system prompt. Android may require **Allow from this source** for Mygent. You can disable this permission again after installation. Device policy can prevent this installation method. Mygent shares only the verified APK with the system installer through a temporary read grant. It never accepts an APK URL or package path from a model or a paired device.
