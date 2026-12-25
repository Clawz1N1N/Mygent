# Desktop installation packages

> These packages are built for verification from the development branch. All previous public releases have been withdrawn.

The manual desktop workflow targets Rune on Windows, macOS and Linux. Each package includes a private Node runtime for subscriptions. Provider downloads and account sign-in are separate. Native packages still need verification on the target systems. The legacy Windows option keeps the previous Electron and WebView2 hosts.

For legacy builds, keep port 17347 available. To change the desktop data directory, set `MYGENT_DESKTOP_DATA` to an absolute private path. Protect this folder because it can contain saved browser sessions.

## Legacy desktop update checks

At startup the packaged app reads metadata for the 50 most recent [GitHub releases](https://github.com/Clawz1N1N/Mygent/releases). It selects the highest newer stable version with one uploaded asset for this OS, architecture and package format, a valid size and SHA-256 digest. Drafts, prereleases and unrelated packages do not trigger reminders. The check sends no chat or account details. GitHub receives the network request. Offline or rate-limited checks leave the installed version unchanged.

Choose **Update available** at the bottom of the sidebar to read release notes from GitHub, or use **Settings → General** to retry. Finish active work first. Only an explicit action downloads a package. For direct updates Mygent rechecks the release version, package and digest and verifies the bytes.

- Windows MSI and macOS DMG are saved in Downloads. Close Mygent and run the installer manually. Only a portable Windows EXE or a Linux tarball replaces its executable in place, preserving the previous executable in a sibling backup directory.
- AppImage and Flatpak open the selected release for manual installation. Keep the same package format and CPU architecture.
- The PWA uses its service worker and prompts before reloading. A website session never installs a native binary.
- The separate Rune client enables metadata checks when its packager sets the build-time `MYGENT_RUNE_PACKAGE` to the exact asset name for that target and `MYGENT_RUNE_VERSION` to its installed version. Its desktop button opens the selected release. Development builds without a package identifier skip discovery.

## Browser and subscriptions

Choose **Browser**, enter a destination and select **Ask Mygent** to set a goal. While the agent controls its tab you can watch it, hide the window or open personal tabs with **+**. Select **Take control** before entering sensitive data. Hand the page back only after leaving private screens. Personal tabs share the browser session. The agent can target only its assigned tab. Close personal tabs before ending the browser session.

In **Settings → Models → OAuth**, approve the plugin for your provider. This separate download requires network access and tar. The upper-right panel shows bytes transferred, percentage when known, verification and installation. **Pause** and **Resume** apply during the current session. If the server cannot resume a transfer, the download restarts. **Cancel** discards the pending download. Mygent verifies packages against pinned SHA-512 digests.

For ChatGPT, choose **Private account** for a separate Codex home or **Use this computer’s Codex sign-in** to reuse the system login. On Windows, Mygent can use the Codex app's own CLI if its versioned OpenAI directory is on PATH. If access fails, select the private profile and sign in. **+ Add account** creates a fresh private profile and starts sign-in. Each account loads its available models and has a **Fetch models** refresh button. **Disconnect** removes the account from Mygent and leaves the CLI login intact. The hosted web app can pair with one selected system or private profile at a time.

The loopback-only `mygent serve` command serves the web client without the desktop shell. Browser storage and desktop storage are separate. Export a backup before switching.

Use [Desktop distribution](https://github.com/Clawz1N1N/Mygent/actions/workflows/distribution.yml) to create packages manually from a reviewed ref. Choose `windows` or `all` for native Windows Rune. Select `windows-legacy` explicitly for the previous Windows host. It only uploads GitHub Actions artifacts. Each downloaded artifact is a ZIP. Extract it first and confirm the commit and build result before installing.

## Windows x64

- **MSI** — Open the per-user wizard. Choose a writable folder (default `%LOCALAPPDATA%\Mygent`), review access and select Start menu and desktop shortcuts independently. The installer places the native GUI and private subscription modules in the `runtime` subfolder. Launch `Mygent.exe` from the main folder or a shortcut. Keep it beside the launcher. Close Mygent before upgrading or uninstalling. Use the MSI for upgrades so Windows Installer can track the files.
- **Portable EXE** — The Windows host carries the same private modules and native GUI. It extracts them offline into a versioned folder under `~/.mygent/rune/portable`. It compares cached files against the embedded bytes on subsequent launches and refuses a modified cache. Account profiles live separately.
- **Subscription startup** — Both variants start the service before opening the GUI and deliver the private session through a pipe. They do not require a global Node installation. The Windows build machine requires Node 26 x64 and Visual Studio C++ tools.

### Legacy Windows packages

- **Portable EXE** — Run the complete executable. It verifies and extracts its embedded archive with Windows tar when the runtime is missing from the local cache. The first launch needs disk space for extraction and can work offline. A bare Cargo build lacks the embedded archive. Supply `MYGENT_RUNTIME_ZIP` for development or package it with [windows-portable.mjs](../tools/windows-portable.mjs).
- **Startup recovery** — Both unsigned packages built by the workflow include a fallback window. If Electron exits with `0x80000003`, Mygent starts the WebView2 host with its own tabbed browser. The Microsoft Edge WebView2 Runtime must be installed. Set `MYGENT_USE_WEBVIEW2=1` before launch to select that host explicitly. WebView2 and Electron use separate browser profiles. You may need to sign into websites again.

## Linux x64 and ARM64

Use the file matching your CPU. The tar.gz and AppImage targets use the system GTK 3 and WebKitGTK 4.1 libraries. The workflow targets Ubuntu 24.04 x64 and ARM64. Compatibility with older distributions is unverified.

- **tar.gz** — Keep the extracted `bin`, `lib` and `share` folders together and start `./bin/mygent`.
- **AppImage** — Make the matching file executable and launch it. Use `--appimage-extract-and-run` when FUSE is unavailable.
- **Flatpak** — The bundle references GNOME Platform 49. Install it with `flatpak install --user ./Mygent-linux-x64.flatpak` or the ARM64 equivalent and run `flatpak run io.github.Clawz1N1N.Mygent`. The sandbox limits access to host applications, CLI profiles and display control.

## macOS Intel and Apple Silicon

Mount the matching DMG, drag **Mygent.app** into **Applications**, eject the disk image and open Mygent from Finder. The native GUI opens from Finder. The subscription runtime is in Contents/Helpers. Mygent requires macOS 13 or later. The app is ad-hoc signed and lacks Apple notarization. Your system may restrict launching it.

## Package checks

The manual workflow includes a [Windows MSI smoke test](../tools/windows/smoke-hosted.ps1) for folder selection, shortcuts, runtime files and uninstall on a disposable GitHub runner. The [Unix host preparation script](../tools/rune_unix.py) checks the official Node archive digest and the native macOS CPU before signing. The Linux jobs target each CPU on its own runner.

Extract the desktop workflow artifacts including their SHA-256 receipts into a private directory. The [release assembly tool](../tools/release_apps.py) uses them to check for file changes and checks the expected platform layouts. The receipts stay out of releases. Use artifacts from trusted workflows only. Receipts distributed alongside files do not authenticate their publisher.
