# Task notifications on iOS

Regenerate the Xcode project from `project.yml` after updating. Mygent embeds the **MygentActivity** widget extension. Sign both targets with the same development team. When changing the app identifier, change the extension identifier to the same value followed by `.activity`.

Enable **Task notifications** in Mygent and allow notification alerts in iOS. Check **Settings → Apps → Mygent** if alerts or Live Activities are disabled. Observer notifications and AI reply previews are separate preferences. Only enable previews if you are comfortable displaying the content on the Lock Screen.

- Work on this device uses a Live Activity when the app can start one in the foreground. It can appear on the Lock Screen and in the Dynamic Island on eligible devices. If a Live Activity cannot start, Mygent requests a regular local notification with a stop action.
- **Stop on this device** opens Mygent and requests cancellation of the matching local operation. The action uses a random token scoped to this run. A notification from a previous process cannot cancel a new task. Completed actions cannot be undone by stopping.
- Other devices' progress uses dismissible notifications. Dismissing a notification does not cancel work on another device.
- iOS controls visibility and scheduling. Updates are coalesced and can be delayed during suspension. The widget marks old content stale after three minutes. Swiping away a card is respected. A Live Activity cannot keep an app alive or guarantee that work continues after it is closed.

This feature uses local notifications and on-device ActivityKit updates. It requires no push notification relay, App Group, or remote signing key. The application and the extension share type definitions in `Sources/AgentActivity.swift`.
