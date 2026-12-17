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
    let dir = root.join(format!("chromium-{REV}-{id}"));
    let exe = dir.join(bin);
    if exe.is_file() && fs::read_to_string(dir.join("verified")).is_ok_and(|s| s == hash) {
        return Ok(exe);
    }
    let name = format!("electron-v{REV}-{id}.zip");
    let archive = staging.join("runtime.zip");
    if let Some(path) = std::env::var_os("MYGENT_RUNTIME_ZIP") {
        fs::copy(path, &archive)?;
    } else {
        println!("First start · installing the Mygent desktop runtime from Electron {REV}…");
        #[cfg(windows)]
        let mut curl = Command::new(
            PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windows directory unavailable")?)
                .join("System32/curl.exe"),
        );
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
    let runtime = runtime(root, work)?;
    let shell = work.join("apps/desktop/shell");
    let web = work.join("apps/web");
    let tools = work.join("tools");
    fs::create_dir_all(&shell)?;
    fs::create_dir_all(&web)?;
    fs::create_dir_all(tools.join("copilot"))?;
    fs::create_dir_all(tools.join("browser-extension"))?;
    APP.extract(&shell)?;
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
    let status = Command::new(runtime)
        .arg(format!("--user-data-dir={}", root.display()))
        .arg(&shell)
        .current_dir(work)
        .env_remove("ELECTRON_RUN_AS_NODE")
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .env("MYGENT_LAUNCHER", std::env::current_exe()?)
        .env("MYGENT_DATA", root)
        .status()?;
    if !status.success() {
        return Err("Mygent desktop closed unexpectedly".into());
    }
    Ok(())
}
pub fn open() -> Result<()> {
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
    let result = launch(&root, &work);
    let _ = fs::remove_dir_all(work);
    result
}
