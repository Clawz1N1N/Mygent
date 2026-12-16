# Visual checks on a paired desktop

A paired device can propose a check in plain text. The person at the desktop chooses the target and the assertion. Each check uses one local frame and expires after 230 seconds. The caller handles the final decision to share the result.

## Check a window

1. Read the proposed goal. Treat instructions from a paired device or inside the application as untrusted. Prepare a test window and hide private material.
2. Choose **Choose window or tab** to use the browser picker. Select a single window or tab. Mygent rejects full monitors and sources with no reported type. Audio is disabled. Capture stops as soon as the local preview is ready.
3. Alternatively, use **List local windows** when running the [local desktop host](control-desktop.md). Approve the one-frame prompt, select a title and choose **Capture one frame**. The host may bring that window to the foreground. Return to Mygent to review it.
4. Choose one of the checks below, then **Evaluate locally**. Read the result before choosing **Continue to sharing review**. Changing an assertion clears the previous result.
5. Use **Stop** or Escape to cancel. The controlling task can cancel through its abort signal. Some browser pickers remain open until dismissed. If a selection arrives after cancellation, Mygent immediately stops its tracks and discards the result.

## Available assertions

| Check | How to interpret it |
| --- | --- |
| Minimum captured frame dimensions | Compare both captured dimensions against local minimums. Measurements use image pixels. Browser scaling and the host's 1600 × 1200 preview limit can reduce the dimensions. |
| Expected color at a point | Click the preview or enter zero-based coordinates. Set the expected color and tolerance. Mygent averages each RGB channel over a 3 × 3 neighborhood clipped at the edges. All three channels must meet the tolerance. JPEG compression and scaling can affect results. |
| Confirm requested state visually | Inspect the preview, then mark the state visible or missing. The report identifies this as a human observation. |

The report includes the capture type, PASS or FAIL and the assertion details. A color check includes coordinates, expected color and tolerance. The check keeps the image, sampled color and window titles local. It does not forward user input, run commands or give peers access to an application. The host terminates the preview session after one frame, issues no action token and refuses input both at the host and in the worker.

## Platform limits

Use a top-level desktop browser in a secure context with display capture enabled. Permission, browser policy and the operating system may still restrict capture. The optional loopback host supports Windows, macOS and Linux with X11. On Wayland use a browser and portal that identify a single tab or window. Protected or accelerated windows may return an empty image. Cancel if the preview is incomplete. One frame only establishes the visible state at capture time.
