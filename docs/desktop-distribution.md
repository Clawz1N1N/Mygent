# Desktop installation packages

Use [Desktop distribution](https://github.com/Clawz1N1N/Mygent/actions/workflows/distribution.yml) to create packages manually from a reviewed ref. The workflow builds the Rust host with the web assets checked into that ref. It only uploads GitHub Actions artifacts. Each downloaded artifact is a ZIP. Extract it first and confirm the commit and build result before installing.

## Windows x64

Open the unsigned MSI for a per-user installation in Local AppData. Launch Mygent from the Start menu and use Ctrl+C in its console to stop it. Close the console before upgrading or uninstalling. Use the newer MSI for managed upgrades. Replacing the executable through the portable updater does not update the Windows Installer database.

## Linux x64 and ARM64

Choose the file matching your CPU. For an AppImage restore its executable bit after extraction and run it in a terminal. If FUSE is unavailable, the packaged runtime also accepts `--appimage-extract-and-run`. The host opens the default browser through `xdg-open`. If that is unavailable, open the loopback address printed in the terminal.

For the Flatpak, install the local bundle with `flatpak install --user ./Mygent-linux-x64.flatpak` or the ARM64 equivalent. Run `flatpak run io.github.Clawz1N1N.Mygent`. The bundle references the Freedesktop 25.08 runtime from Flathub. First installation can require network access. Its sandbox allows networking for the local browser and selected services. Programs installed only on the host, including external provider CLIs, may be unavailable inside the sandbox. Use a fresh package for upgrades of AppImage and Flatpak installations.

## macOS Intel and Apple Silicon

Mount the matching DMG and copy the entire Mygent folder to a writable location. Open **Launch Mygent.command**. Keep the Terminal window open while working. Press Ctrl+C to quit. The host executable has an ad-hoc signature. The images lack Apple notarization and your system may restrict launching them.

The manual workflow checks the Windows installer size, runs the x64 AppImage version command, validates Linux desktop entries, and verifies each macOS executable architecture, signature and disk image. These checks do not establish successful installation on a user's machine.
