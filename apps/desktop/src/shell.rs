//! Materialize the bundled application separately from its pinned Chromium runtime.
use crate::{Dir, WEB, include_dir};
use sha2::{Digest, Sha256};
use std::{
    fs, io,
    path::{Path, PathBuf},
    process::Command,
};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
static APP: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/shell");
const REV: &str = "45.8.1";

fn platform() -> Result<(&'static str, &'static str, &'static str)> {
    Ok(match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => (
            "win32-x64",
            "electron.exe",
            "79952d052efe63056a11e868b1261585222a2bad42591d92ee90e7c0e10d1178",
        ),
        ("macos", "x86_64") => (
            "darwin-x64",
            "Electron.app/Contents/MacOS/Electron",
            "437f2d5572d70ba33109620f246045075849a2042bc2f3c487cf04adb1f5752f",
        ),
        ("macos", "aarch64") => (
            "darwin-arm64",
            "Electron.app/Contents/MacOS/Electron",
            "953b6663354bfe9cc51a2a75eb272d1f661a5c508bb0dab0f00cc94325d595ac",
        ),
        ("linux", "x86_64") => (
            "linux-x64",
            "electron",
            "d481723fa62485b11f9fb475f8d22b4d5646f39a500d4b4767f105c98140ed97",
        ),
        ("linux", "aarch64") => (
            "linux-arm64",
            "electron",
            "45abbcde253e7f48aa174580900b5337a596ad066cb337c2184dad05e16a87e2",
        ),
        _ => return Err("Unsupported desktop platform".into()),
    })
}
fn digest(file: &Path) -> Result<String> {
    let mut state = Sha256::new();
    io::copy(&mut fs::File::open(file)?, &mut state)?;
    Ok(format!("{:x}", state.finalize()))
}
fn runtime(root: &Path, staging: &Path) -> Result<PathBuf> {
    let (id, bin, hash) = platform()?;
    #[cfg(target_os = "macos")]
    if let Some(contents) = std::env::current_exe()?
        .parent()
        .filter(|dir| dir.ends_with("Contents/MacOS"))
        .and_then(Path::parent)
    {
        let bundled = contents.join("Helpers").join(bin);
        if !bundled.is_file() {
            return Err(
                "Missing desktop runtime. Copy the complete Mygent.app from the disk image.".into(),
            );
        }
        return Ok(bundled);
    }
    #[cfg(windows)]
    if let Some(base) = std::env::current_exe()?.parent() {
        let installed = base.join("runtime").join(bin);
        if installed.is_file() && !has_payload(&std::env::current_exe()?)? {
            return Ok(installed);
        }
    }
    let dir = root.join(format!("chromium-{REV}-{id}"));
    let exe = dir.join(bin);
    if exe.is_file() && fs::read_to_string(dir.join("verified")).is_ok_and(|s| s == hash) {
        return Ok(exe);
    }
    let archive = staging.join("runtime.zip");
    #[cfg(windows)]
    if !extract_archive(&std::env::current_exe()?, &archive)? {
        if let Some(path) = std::env::var_os("MYGENT_RUNTIME_ZIP") {
            fs::copy(path, &archive)?;
        } else {
            return Err("The desktop runtime is missing. Repair Mygent with the installer or use the complete portable EXE.".into());
        }
    }
    #[cfg(target_os = "linux")]
    let embedded = extract_archive(&std::env::current_exe()?, &archive)?;
    #[cfg(not(any(windows, target_os = "linux")))]
    let embedded = false;
    #[cfg(not(windows))]
    if !embedded {
        if let Some(path) = std::env::var_os("MYGENT_RUNTIME_ZIP") {
            fs::copy(path, &archive)?;
        } else {
            let name = format!("electron-v{REV}-{id}.zip");
            #[cfg(not(windows))]
            let mut curl = Command::new("/usr/bin/curl");
            if !curl
                .args([
                    "--disable",
                    "--proto",
                    "=https",
                    "--proto-redir",
                    "=https",
                    "--fail",
                    "--location",
                    "--retry",
                    "2",
                    "--connect-timeout",
                    "20",
                    "--max-time",
                    "1800",
                    "--max-filesize",
                    "350000000",
                    "--output",
                ])
                .arg(&archive)
                .arg(format!(
                    "https://github.com/electron/electron/releases/download/v{REV}/{name}"
                ))
                .status()?
                .success()
            {
                return Err(
                    "Runtime download failed. Check network access or provide MYGENT_RUNTIME_ZIP."
                        .into(),
                );
            }
        }
    }
    if digest(&archive)? != hash {
        return Err("Electron archive failed SHA-256 verification".into());
    }
    let unpack = staging.join("runtime");
    fs::create_dir(&unpack)?;
    #[cfg(windows)]
    let status = Command::new(
        PathBuf::from(std::env::var_os("SystemRoot").ok_or("Missing SystemRoot")?)
            .join("System32/tar.exe"),
    )
    .creation_flags(0x0800_0000)
    .arg("-xf")
    .arg(&archive)
    .arg("-C")
    .arg(&unpack)
    .status()?;
    #[cfg(target_os = "macos")]
    let status = Command::new("/usr/bin/ditto")
        .args(["-x", "-k"])
        .arg(&archive)
        .arg(&unpack)
        .status()?;
    #[cfg(not(any(windows, target_os = "macos")))]
    let status = Command::new("/usr/bin/unzip")
        .env_remove("UNZIP")
        .env_remove("UNZIPOPT")
        .arg("-q")
        .arg(&archive)
        .arg("-d")
        .arg(&unpack)
        .status()?;
    if !status.success() || !unpack.join(bin).is_file() {
        return Err("Could not unpack the desktop runtime".into());
    }
    fs::write(unpack.join("verified"), hash)?;
    fs::rename(unpack, dir)?;
    fs::remove_file(archive)?;
    Ok(exe)
}
fn launch(root: &Path, work: &Path) -> Result<()> {
    let shell = work.join("apps/desktop/shell");
    let web = work.join("apps/web");
    let tools = work.join("tools");
    fs::create_dir_all(&shell)?;
    fs::create_dir_all(&web)?;
    fs::create_dir_all(tools.join("copilot"))?;
    fs::create_dir_all(tools.join("browser-extension"))?;
    APP.extract(&shell)?;
    fs::write(shell.join("mygent.ico"), include_bytes!("../mygent.ico"))?;
    WEB.extract(&web)?;
    macro_rules! file {
        ($path:literal) => {
            fs::write(
                tools.join($path),
                include_bytes!(concat!("../../../tools/", $path)),
            )?
        };
    }
    file!("subscriptions.mjs");
    file!("codex.mjs");
    file!("antigravity.mjs");
    file!("claude.mjs");
    file!("copilot/index.mjs");
    file!("copilot/package-lock.json");
    file!("browser-extension/page.js");
    // A WebView2 session uses only the private Node host. In particular, never
    // extract Chromium before the host can start on a recovery-only machine.
    #[cfg(all(windows, webview_fallback))]
    let recovery = root.join(format!("webview2-{REV}"));
    #[cfg(all(windows, webview_fallback))]
    if std::env::var_os("MYGENT_USE_WEBVIEW2")
        .map_or_else(|| recovery.is_file(), |value| value != "0")
    {
        if let Err(error) = fallback(root, work) {
            // Give the regular runtime another chance on the next launch.
            let _ = fs::remove_file(recovery);
            return Err(error);
        }
        return Ok(());
    }
    let runtime = runtime(root, work)?;
    let mut child = Command::new(&runtime);
    #[cfg(windows)]
    child.creation_flags(0x0800_0000);
    let status = child
        .arg(format!("--user-data-dir={}", root.display()))
        .arg(&shell)
        .current_dir(work)
        .env_remove("ELECTRON_RUN_AS_NODE")
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .env("MYGENT_LAUNCHER", std::env::current_exe()?)
        .env("MYGENT_DATA", root)
        .status()?;
    #[cfg(all(windows, webview_fallback))]
    if status.code().map(|code| code as u32) == Some(0x8000_0003) {
        fallback(root, work)?;
        // Cache only a verified recovery after this specific Chromium failure.
        let _ = fs::File::create_new(recovery);
        return Ok(());
    }
    if !status.success() {
        return Err(format!("Mygent desktop exited ({status}). Please restart the app or repair the desktop installation.").into());
    }
    Ok(())
}
#[cfg(all(windows, webview_fallback))]
fn fallback(root: &Path, work: &Path) -> Result<()> {
    static VIEW: Dir<'_> = include_dir!("$MYGENT_WINDOWS_FALLBACK");
    let dir = work.join("native");
    fs::create_dir(&dir)?;
    VIEW.extract(&dir)?;
    // Start the local service first. WebView2 must never own Codex's process tree.
    // Reuse an identical signed installation when present. Never execute via PATH.
    const NODE_SHA: &str = "14c768f33959dd5678c37be4d8c31784f6821dedd3b7fe49831858d6d1345623";
    let installed = std::env::var_os("ProgramFiles")
        .map(PathBuf::from)
        .map(|p| p.join("nodejs/node.exe"))
        .filter(|path| path.is_absolute() && digest(path).is_ok_and(|hash| hash == NODE_SHA));
    let host = if let Some(path) = installed {
        path
    } else {
        let host = dir.join("node.exe");
        let unpacked = Command::new(
            PathBuf::from(std::env::var_os("SystemRoot").ok_or("Missing SystemRoot")?)
                .join("System32/tar.exe"),
        )
        .creation_flags(0x0800_0000)
        .arg("-xf")
        .arg(dir.join("host.zip"))
        .arg("-C")
        .arg(&dir)
        .arg("node.exe")
        .status()?;
        if !unpacked.success() || digest(&host)? != NODE_SHA {
            return Err("Failed to verify the private subscription runtime".into());
        }
        host
    };
    let mut child = Command::new(host);
    child
        .current_dir(work)
        .creation_flags(0x0800_0000)
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .env_remove("ELECTRON_RUN_AS_NODE")
        .env("MYGENT_LAUNCHER", std::env::current_exe()?)
        .env("MYGENT_DATA", root)
        .arg(work.join("apps/desktop/shell/fallback.cjs"))
        .arg("--start-view");
    let status = child.status()?;
    if !status.success() {
        return Err(format!(
            "WebView2 exited ({status}). Check the installed Microsoft Edge WebView2 runtime."
        )
        .into());
    }
    Ok(())
}
pub fn open() -> Result<()> {
    with_workdir(launch)
}
#[cfg(windows)]
pub fn check_runtime() -> Result<()> {
    with_workdir(|root, work| {
        let executable = runtime(root, work)?;
        println!("{}", executable.display());
        Ok(())
    })
}
fn with_workdir(action: fn(&Path, &Path) -> Result<()>) -> Result<()> {
    let root = std::env::var_os("MYGENT_DESKTOP_DATA")
        .map(PathBuf::from)
        .or_else(|| std::env::home_dir().map(|h| h.join(".mygent/desktop")))
        .ok_or("No home directory")?;
    if !root.is_absolute() {
        return Err("Desktop directory must be absolute".into());
    }
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.recursive(true).create(&root)?;
    let work = root.join(format!(
        "session-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)?
            .as_millis()
    ));
    builder.recursive(false).create(&work)?;
    let result = action(&root, &work);
    let _ = fs::remove_dir_all(work);
    result
}

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
pub fn show_error(message: &str) {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn MessageBoxW(hwnd: usize, text: *const u16, caption: *const u16, flags: u32) -> i32;
    }
    let text: Vec<u16> = message.encode_utf16().chain([0]).collect();
    let title: Vec<u16> = "Mygent".encode_utf16().chain([0]).collect();
    // SAFETY: Both UTF-16 buffers remain live and NUL-terminated during this call.
    unsafe {
        MessageBoxW(0, text.as_ptr(), title.as_ptr(), 0x10);
    }
}

#[cfg(any(windows, target_os = "linux"))]
fn payload(file: &mut fs::File) -> Result<Option<u64>> {
    use io::{Read, Seek, SeekFrom};
    let end = file.metadata()?.len();
    if end < 24 {
        return Ok(None);
    }
    file.seek(SeekFrom::End(-24))?;
    let mut footer = [0u8; 24];
    file.read_exact(&mut footer)?;
    if &footer[8..] != b"MYGENT-RUNTIME01" {
        return Ok(None);
    }
    let len = u64::from_le_bytes(footer[..8].try_into()?);
    if len == 0 || len > 350_000_000 || len >= end - 24 {
        return Err("Invalid portable runtime length".into());
    }
    file.seek(SeekFrom::Start(end - 24 - len))?;
    Ok(Some(len))
}
#[cfg(windows)]
pub(crate) fn has_payload(exe: &Path) -> Result<bool> {
    Ok(payload(&mut fs::File::open(exe)?)?.is_some())
}
#[cfg(any(windows, target_os = "linux"))]
fn extract_archive(exe: &Path, archive: &Path) -> Result<bool> {
    use io::Read;
    let mut file = fs::File::open(exe)?;
    let Some(len) = payload(&mut file)? else {
        return Ok(false);
    };
    if io::copy(&mut file.take(len), &mut fs::File::create_new(archive)?)? != len {
        return Err("Incomplete portable runtime".into());
    }
    Ok(true)
}
