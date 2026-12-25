# Android test actions

In the Android 12+ Rune app, open **Chats → Device tests**. In the web workspace, use **Devices → Android → Computer Use → Test a debug app**. This optional developer feature uses Android's [AccessibilityService](https://developer.android.com/reference/android/accessibilityservice/AccessibilityService) and [AccessibilityNodeInfo](https://developer.android.com/reference/android/view/accessibility/AccessibilityNodeInfo) interfaces. It is intended for your own debug builds with ordinary Android resource IDs. A browser, iOS client or paired peer cannot invoke this native test panel.

## Verify an action

Choose **Long press** for a control that supports the Android long-click action. **Check visible and enabled** is a read-only local action. For taps, long presses, scrolling or text replacement, optionally enter the resource ID of the control you expect after the action. The native banner shows both IDs. Mygent issues the action once and checks the active window on accessibility events and at intervals of 16–128 ms for up to five seconds, within the session deadline. This requires a single visible, enabled, non-sensitive match in the chosen app. A control already visible before the action can also pass. Check the result before repeating any action. The banner's Cancel button stops observation and cannot undo a sent action.

## Freefall sequences

Use **Freefall · Run a sequence** for a local script of at least two steps (16 KiB of ASCII for the native bridge, 30 seconds total) against your own debuggable app. Enter one operation and one resource ID per line. Follow every tap, longPress, forward or backward with a visible, gone, enabled, disabled, selected, checked or unchecked assertion. A sequence can also be entirely read-only. The model may draft a sequence from a separately confirmed screenshot and allowed IDs. Review it in the editor, choose **Review sequence in Android**, then confirm each listed step together in the native banner.

Use **visible** for labels or disabled controls. Use **gone** to verify removal from the current accessibility tree after an earlier action or observation on the same ID. Mygent checks for absence over at least 96 ms in a populated window. Reappearance or a window change restarts that interval. A hidden node still present in the tree does not qualify.

```text
tap show_settings
enabled notifications
tap notifications
checked notifications
```

Each action runs at most once. A relevant accessibility event can wake a pending read early. The fallback delay starts at 16 ms and doubles up to 128 ms. Each check gets up to 2.5 seconds within the overall 30-second session. Timings include waits. An unexpected foreground app, duplicate match, cancellation or failed check ends the run. Already submitted actions cannot be undone. No shell, root or Shizuku privilege is needed. The same service handles all three Android configurations.

## Before use

1. Install an app you control with an exported launcher activity, `FLAG_DEBUGGABLE` and a visible, enabled control with a unique ID. For example, use a button declared with `android:id="@+id/save_button"`. Use dummy data.
2. Read the permissions disclosure under **Review accessibility access**. If you agree, open Android accessibility settings and enable **Mygent test actions** yourself. This grants Android accessibility access, a powerful system permission. Managed devices or sideload restrictions may prevent it. Mygent does not change settings or bypass restrictions.
3. Return to Mygent. Enter `save_button` without the package prefix and select **Tap**. For a scrollable list use its ID and **Scroll forward** or **Scroll back**. **Replace test text** accepts up to 100 characters of sample text in an ordinary text input. It replaces the entire value.
4. Tap **Choose test app**. Android renders a native picker containing only visible debuggable, non-system launcher packages other than Mygent. Check the exact package name. Selecting an app opens it.
5. Navigate to the intended control if needed. Read the Mygent banner in the target app and tap **Run once** or **Cancel** within 30 seconds. Returning to Mygent cancels pending actions. Check the result visually. An accepted Android action does not guarantee an application state change.
6. Disable the service in Android settings after testing. **Cancel test** clears a request but leaves the service enabled. Use **Take screenshot** separately for a reviewed image. Screen capture uses the Android system dialog and a second preview. Sending an image to a model requires separate confirmation.

## Checks requested by a verified peer

With **Mygent test actions** enabled, a verified controller can request one read-only check on this Android device. Keep Mygent open here. The request supplies a description, which the native dialog displays as untrusted text. It cannot choose an app, supply an input value, run a tap or request a screenshot.

1. Check the request. For example, to verify that a save button is available, type its resource ID `save_button` on the Android device. Choose your installed debug build from the native list.
2. Navigate to the expected view and confirm **Check once** in the app banner. Use **Cancel** at any point to discard the check. The native session allows 90 seconds in total and at most 30 seconds in the selected app.
3. Return to Mygent to review the result before sharing. The caller receives only the expected state and a fixed PASS or FAIL report. PASS requires one visible, non-sensitive matching control in the active debug window in the state chosen locally. Supported states include enabled, disabled, selected, checked and unchecked. Checked and unchecked require a checkable control. FAIL can also mean the app does not expose an accessible resource ID.

Stopping the local execution or cancelling the controlling request ends the pending native session. Returning before confirmation, interrupting the accessibility service or reloading the page also cancels it. The web bridge gives up after two minutes, including time to return for review.

## Boundaries

The service restricts events to a single selected package during the short review period. The final check requires an unlocked screen, the expected UID and foreground window, exactly one matching view and no password or accessibility-sensitive marking. Only the local test panel can request a click, semantic scroll or text replacement on the named node. Raw gesture injection is disabled. The service does not enumerate screen contents, transmit app names or field contents to JavaScript, enable a privileged shell, accept remote input actions, or capture frames. Input may be unavailable in Compose, WebView, Flutter, games or custom views without a matching Android accessibility resource ID. A malicious app can misrepresent its own controls. Use only trusted development builds.

This source change requires a new APK. Physical-device validation on stock Android, Shizuku and root configurations is still pending.
