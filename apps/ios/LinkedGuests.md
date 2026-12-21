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

## Register a developer-owned scene

Add your source or signed dependency to the Mygent target. In
`Sources/LinkedGuestController.swift`, append a `LinkedGuest` entry to
`LinkedGuest.available`. Supply a factory for a new UIViewController, a
minimum height, a local script, exact UIButton accessibility identifiers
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
