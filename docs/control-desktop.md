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

1. Open the local address and the screen control dialog. Choose a window and approve the native prompt within 60 seconds. Approval reveals up to 128 visible window titles to the local UI.
2. Select the exact window before requesting a frame. The first frame request locks that choice until you stop. If activation fails, switch to the window yourself within three seconds.
3. Review the image and prepare actions. For example, click the preview or enter `click 150 80`, `text Hello`, and `key tab` on separate lines. Inspect every action before confirming. A selected external vision provider receives the frame and task only after the UI prompts you.
4. Use **Stop** in Mygent or **Ctrl+C** in the host console. Sessions expire after five minutes. Already delivered input cannot be undone. If a batch fails, inspect the window before retrying. Some actions may have run.

## Limits and privacy

- The host accepts same-origin JSON POSTs with an explicit client header and a random session token after start. It has no command, file access or remote forwarding API. A local process handles the session over pipes. Frames are JPEGs in memory up to 1600 × 1200. No periodic recording or frame log is kept by the host.
- Each frame permits one batch of 1–8 actions for 30 seconds. Only clicks, scrolling, single-line text up to 512 UTF-16 units and allowlisted keys are accepted. Focus and geometry are checked before input. The window can still change between checks. A window may include several browser tabs, documents or sensitive dialogs. Avoid terminals, password managers, private data and untrusted pages. Do not use other input devices while a batch runs.
- Windows uses PrintWindow and SendInput at normal privileges. Some protected or accelerated apps can return a blank frame or reject input.
- macOS requires Screen Recording and Accessibility permissions for the Python host. Quartz window capture must be available. If multiple windows share an app, bring the selected window forward manually.
- Linux requires X11, an EWMH window manager, XTEST, a standard 24/32-bit little-endian display and Tkinter (often packaged as python3-tk). Text is limited to characters in the base keyboard layout. Wayland is unsupported.
- Run `node --test tests/control-host.mjs` for the HTTP tests. Set `MYGENT_TEST_CONTROL_PYTHON=1` to also exercise the Python protocol against a synthetic image and a simulated input recorder.
