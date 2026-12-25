# Native app scenes in Mygent for iOS

Open the iOS test lab on an iPhone or iPad, then choose **Open linked apps**.
The included Task board is a native UIKit scene. Try **Run checks**, then
**Snapshot**. **New instance** discards the current session and creates a
fresh view controller. A run stops on a failed precondition, on user request
or when the app loses focus. The latest frame is rendered from this scene
only and stays on the device.

The driver records elapsed milliseconds per step, yields after a tap and
polls pending read-only assertions with adaptive delays of 16–128 ms.
It stops on ambiguity, a lost session, or an expired 15-second plan.
The local preview refreshes on state changes, taps, failure and completion.
During a pending observation a half-second heartbeat refreshes the preview.
Frame reuse never reuses a button or authorizes another tap.

**Freefall · Choose linked app** lists the registered scenes and their exact
control IDs. Compose at least two WDA-style steps within the 16 KiB review budget and follow each tap with an
observation. Approve the plan in the native scene. The local driver treats
both visible and unique as one visible matching control. Only registered
buttons can receive a tap. Timings, results and skipped steps return to the
local lab. This route never connects to a runner.

## IPA profiles

For a one-time installation, choose **Send IPA without saving a profile**.
Pick your own IPA in Files, check the bundle ID and version, then select
**Open temporary IPA in…** and choose LiveContainer. iOS provides a temporary
copy. Mygent inspects its structure and keeps no permanent package profile.
If LiveContainer is missing from the menu, import the original in LiveContainer.
Confirm installation there before linking anything in Mygent.

On return, **Review installed guest** can save a shortcut or open the WDA
review screen. The suggested name follows [LiveContainer 3.8.0's installation
logic](https://github.com/LiveContainer/LiveContainer/blob/3.8.0/LiveContainerSwiftUI/Views/AppList/LCAppListView.swift#L628-L679).
A new installation typically uses the bundle ID followed by `.app`.
Additional copies can have a suffix. Verify the actual name and data folder
or paste the launch link. Temporary review ends when you close the library.
Use **Link guest without IPA** to resume later.

If an imported profile has the bundle ID of a registered scene, its library
entry offers **Open linked build**. Only the implementation linked with Mygent
executes. A metadata match cannot verify the version or authorize execution
of an archive. **Save linked state to profile** stores a snapshot separately
for each profile and scene. Reopen the linked build to restore that state.
**New instance** clears the current working copy. Save again to replace the
previous snapshot. Deleting the profile removes its saved state.

## Register a developer-owned scene

Add your source or signed dependency to the Mygent target. In
`Sources/LinkedGuestController.swift`, append a `LinkedGuest` entry to
`LinkedGuest.available`. Supply a unique lowercase scene ID of 1–64 letters,
digits or hyphens, the source app's bundle identifier, a factory for a new
UIViewController, a minimum height, a local script, exact UIControl accessibility identifiers
and the subset whose touchUpInside actions can be tested. Build and sign
Mygent with this dependency. Keep the first Task board entry for the
reviewed coordinator flow.

A script accepts one action and identifier per line. Actions are find,
enabled, disabled, selected, absent and tap. Each plan has up to 16 steps.
The driver re-resolves controls after each step. Duplicate IDs fail.
The scene can use GuestSession to store up to 64 values of at most
64 KiB each during its lifetime. Trusted linked code shares Mygent's
process and system sandbox. Developers must restrict each scene
to its own session data.

The optional 15-minute pairing mode is restricted to Task board. Choose
up to four actions on the receiving device and approve the native plan
before execution. The coordinator receives outcomes only. The guest
controller never opens imported executable files. The IPA library and
the separately signed XCTest runner have independent roles.

## Local and external tests

A linked scene uses GuestKit directly through the linkedGuest route. The native
driver returns ordered outcomes and elapsed times for local batches. It does
not contact a test server. For an independent application, use the signed
[WebDriverAgent runner](../../docs/ios-lab.md) instead.
