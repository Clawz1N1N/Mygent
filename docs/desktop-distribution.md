# Desktop installation packages

The EXE, MSI, tar.gz, AppImage and DMG launch the Mygent desktop shell. The first launch downloads the matching [Electron 45.8.1 ZIP](https://github.com/electron/electron/releases/tag/v45.8.1), checks the SHA-256 in [shell.rs](../apps/desktop/src/shell.rs) and extracts it under `~/.mygent/desktop`. For an offline first start set `MYGENT_RUNTIME_ZIP` to the absolute path of that official archive. Use an absolute private `MYGENT_DESKTOP_DATA` directory to relocate the entire profile. Keep the profile private, including saved website sessions. Leave port 17347 available.

The launcher needs curl and the system archive tool (tar on Windows, ditto on macOS, unzip on Linux). Linux needs Chromium system libraries and a working sandbox. Private provider packages also use tar. Use **Settings → Models → OAuth** to install a provider. Downloads require network access and use pinned SHA-512 digests. Sign in with the provider in its official flow.

For ChatGPT, the **Mygent · private login** choice uses a separate Codex home under `profiles/codex`. If Windows blocks access to an existing account, select this profile and complete the official login. **Existing Codex profile** uses the original Codex app CLI when its versioned OpenAI directory is on the Windows PATH. Choose the same profile in the website pairing window. The official CLI owns its credentials. Signing into one profile does not sign you into the other.

**Browser** opens a dedicated agent tab. Use **Show tab** to watch. The viewer shows frames while visible. Use **Private sign-in** to pause actions before entering sensitive data. Use **Resume** after leaving private screens. Personal tabs share the browser session but the agent can target only its assigned tab. Close personal tabs before ending the browser session. Closing the viewer hides it. Closing the main window exits Mygent.

The loopback-only `mygent serve` command serves the web client without the desktop shell. Browser storage and desktop storage are separate. Export a backup before switching.

Use [Desktop distribution](https://github.com/Clawz1N1N/Mygent/actions/workflows/distribution.yml) to create packages manually from a reviewed ref. The workflow builds the Rust host with the web assets checked into that ref. It only uploads GitHub Actions artifacts. Each downloaded artifact is a ZIP. Extract it first and confirm the commit and build result before installing.

## Windows x64

Open the unsigned MSI for a per-user installation in Local AppData. Launch Mygent from the Start menu. Close the app before upgrading or uninstalling. Use the newer MSI for managed upgrades. Replacing the executable through the portable updater does not update the Windows Installer database.

## Linux x64 and ARM64

Choose the file matching your CPU. For an AppImage restore its executable bit after extraction and run it in a terminal. If FUSE is unavailable, the packaged runtime also accepts `--appimage-extract-and-run`. The AppImage launches the same dedicated Chromium shell as the tar.gz package.

For the Flatpak, install the local bundle with `flatpak install --user ./Mygent-linux-x64.flatpak` or the ARM64 equivalent. Run `flatpak run io.github.Clawz1N1N.Mygent`. The bundle references the Freedesktop 25.08 runtime from Flathub. First installation can require network access. The Flatpak starts a local web host and asks the desktop portal to open it in the system browser. Use the loopback URL printed in the terminal if the portal cannot open it. For the integrated Chromium viewer and private CLI plugins use the tar.gz or AppImage. Use a fresh package for upgrades of AppImage and Flatpak installations.

## macOS Intel and Apple Silicon

Mount the matching DMG and copy the entire Mygent folder to a writable location. Open **Launch Mygent.command**. Keep the Terminal window open while working. Press Ctrl+C to quit. The host executable has an ad-hoc signature. The images lack Apple notarization and your system may restrict launching them.

The manual workflow checks the Windows installer size, runs the x64 AppImage version command, validates Linux desktop entries, and verifies each macOS executable architecture, signature and disk image. These checks do not establish successful installation on a user's machine.
