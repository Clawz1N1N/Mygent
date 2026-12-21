# Local desktop control

Start this optional host only on a computer you operate. It serves Mygent and its control API on [127.0.0.1:17350](http://127.0.0.1:17350/). Keep the port local and use a trusted browser profile. This independent adapter uses operating system APIs.

## Setup

Use Node.js 22+, Python 3.11+ with Tkinter and an interactive desktop. From the repository root in PowerShell, run

```powershell
python -m venv "$HOME/.mygent-control"
$env:MYGENT_PYTHON="$HOME/.mygent-control/Scripts/python.exe"
& $env:MYGENT_PYTHON -m pip install -r tools/control-requirements.txt
node tools/control-host.mjs
```

On macOS or Linux, run

```sh
python3 -m venv "$HOME/.mygent-control"
export MYGENT_PYTHON="$HOME/.mygent-control/bin/python"
"$MYGENT_PYTHON" -m pip install -r tools/control-requirements.txt
node tools/control-host.mjs
```

Keep the environment variable set when restarting the host. Only the first run needs the virtual environment and installation.

## Use the preview

Choose **+ → Computer use** by the message box. **Open screenshot** accepts a local PNG, JPEG or WebP up to 24 MiB and 40 megapixels. Screenshots and ordinary browser screen sharing support preview and planning. On browsers with video frame callbacks, **Live preview** follows incoming shared frames locally. Pause to inspect a frame. Adding an action or requesting a plan freezes the preview. Stop releases the stream. For actions on a dedicated browser tab, use the separate [browser workspace](browser-workspace.md).

Select **On device · manual commands** for local planning. Clicking a point in the preview adds it to the numbered action list. Alternatively, type one command per line and choose **Plan actions**. This example clicks a text field, enters a greeting and advances focus.

```text
click 150 80
text Hello
key tab
```

Coordinates are pixels on the preview, measured from the top left. For example, `scroll 100 120 3` scrolls down three steps at that point. Negative values scroll up. Use the × button next to a step to remove it. A vision model can suggest a plan after you approve sharing the current frame and task with the named provider. Treat on-screen instructions as untrusted. Check the target, text and coordinates in the separate **Run** confirmation.

## Connect a desktop window

1. Open the local address and the screen control dialog. Choose a window and approve the native prompt within 60 seconds. Approval reveals up to 128 visible window titles to the local UI.
2. Select the exact window before requesting a frame. The first frame request locks that choice until you stop. If activation fails, switch to the window yourself within three seconds.
3. Review the image and prepare actions. For example, click the preview or enter `click 150 80`, `text Hello`, and `key tab` on separate lines. Inspect every action before confirming. A selected external vision provider receives the frame and task only after the UI prompts you.
4. Use **Stop** in Mygent or **Ctrl+C** in the host console. Sessions expire after five minutes. Already delivered input cannot be undone. If a batch fails, inspect the window before retrying. Some actions may have run.

## Change-aware observation

The Windows, macOS and X11 adapters compare the entire scaled image and window geometry with the previous preview. After input, a changed frame returns immediately. If unchanged, the worker can recheck after 25, 50 and 100 ms, subject to a 220 ms scheduling budget. OS capture time can exceed that budget. An unchanged preview skips JPEG encoding and transfer. The client receives a new single-use frame ID and clears the action list. A changed appearance alone does not prove an action succeeded.

The dedicated browser assistant separately compares rendered text, title and control labels. It rechecks locally while the page is static and stops an immediate repeat of the same action on an unchanged view. Every probe checks the site grant and private sign-in state.

## Limits and privacy

- The host accepts same-origin JSON POSTs with an explicit client header and a random session token after start. It has no command, file access or remote forwarding API. A local process handles the session over pipes. Frames are JPEGs in memory up to 1600 × 1200. No periodic recording or frame log is kept by the host.
- Each frame permits one batch of 1–8 actions for 30 seconds. Only clicks, scrolling, single-line text up to 512 UTF-16 units and allowlisted keys are accepted. Focus and geometry are checked before input. The window can still change between checks. A window may include several browser tabs, documents or sensitive dialogs. Avoid terminals, password managers, private data and untrusted pages. Do not use other input devices while a batch runs.
- Windows uses PrintWindow and SendInput at normal privileges. Some protected or accelerated apps can return a blank frame or reject input.
- macOS requires Screen Recording and Accessibility permissions for the Python host. Quartz window capture must be available. If multiple windows share an app, bring the selected window forward manually.
- Linux input requires X11, an EWMH window manager, XTEST, a standard 24/32-bit little-endian display and Tkinter (often packaged as python3-tk). Text is limited to characters in the base keyboard layout. On Wayland, use **Share window** in a browser with a working system screen-share picker. The browser must report a single window or tab. This path supports local preview and planning only. The host refuses XWayland input.
- Run `node --test tests/control-host.mjs` for the HTTP tests. Set `MYGENT_TEST_CONTROL_PYTHON=1` to also exercise the Python protocol against a synthetic image and a simulated input recorder.
- Set `CHROMIUM_PATH` and run `node --test tests/control-ui.mjs` to check screenshot preview, declining and approving a batch, coordinate scaling and stop with an in-memory test window. The test cannot send operating system input.
