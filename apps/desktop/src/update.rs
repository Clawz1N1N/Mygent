//! Only user-confirmed updates from the official stable release channel.
//! A restart is manual. Never execute a downloaded program in the host process.
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
#[cfg(not(target_os = "macos"))]
use std::path::Path;
use std::{
    fs,
    io::{Read, Write},
    process::{Command, Stdio},
    sync::Mutex,
};
use tiny_http::{Header, Method, Request, Response};

const CURRENT: &str = env!("CARGO_PKG_VERSION");
const API: &str = "https://api.github.com/repos/Clawz1N1N/Mygent/releases/latest";
const MAX: u64 = 256 * 1024 * 1024;
static INSTALLED: Mutex<bool> = Mutex::new(false);
type Result<T> = std::result::Result<T, &'static str>;

fn asset() -> Result<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => Ok("Mygent-windows-x64.exe"),
        ("linux", "x86_64") => Ok("Mygent-linux-x64.tar.gz"),
        ("linux", "aarch64") => Ok("Mygent-linux-arm64.tar.gz"),
        ("macos", "x86_64") => Ok("Mygent-macos-intel.dmg"),
        ("macos", "aarch64") => Ok("Mygent-macos-apple-silicon.dmg"),
        _ => Err("No update package for this platform."),
    }
}
fn version(s: &str) -> Result<[u32; 3]> {
    let mut parts = s.split('.');
    let mut numbers = [0; 3];
    let error = "Unsupported release version.";
    for n in &mut numbers {
        let p = parts.next().ok_or(error)?;
        *n = p.parse().map_err(|_| error)?;
        if n.to_string() != p {
            return Err(error);
        }
    }
    if parts.next().is_some() {
        return Err(error);
    }
    Ok(numbers)
}
fn output(cmd: &mut Command, max: u64, error: &'static str) -> Result<Vec<u8>> {
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| error)?;
    let mut data = Vec::new();
    let ok = child
        .stdout
        .take()
        .unwrap()
        .take(max + 1)
        .read_to_end(&mut data)
        .is_ok()
        && data.len() as u64 <= max;
    if !ok {
        let _ = child.kill();
    }
    if !child.wait().is_ok_and(|s| s.success()) || !ok {
        return Err(error);
    }
    Ok(data)
}
fn fetch(url: &str, max: u64) -> Result<Vec<u8>> {
    #[cfg(windows)]
    let mut cmd = Command::new(
        std::path::PathBuf::from(
            std::env::var_os("SystemRoot").ok_or("Missing Windows system folder.")?,
        )
        .join("System32/curl.exe"),
    );
    #[cfg(not(windows))]
    let mut cmd = Command::new("/usr/bin/curl");
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000);
    cmd.args([
        "--disable",
        "--fail",
        "--silent",
        "--proto",
        "=https",
        "--proto-redir",
        "=https",
        "--connect-timeout",
        "12",
        "--max-time",
        "180",
        "--max-filesize",
        &max.to_string(),
        "--user-agent",
        "Mygent-Desktop-Updater",
    ]);
    if url != API {
        cmd.args(["--location", "--max-redirs", "3"]);
    }
    cmd.arg(url);
    output(
        &mut cmd,
        max,
        "Could not retrieve the stable GitHub release. Check availability, connection and system curl.",
    )
}
fn manifest(data: &Value) -> Result<Value> {
    if data["draft"] != false || data["prerelease"] != false {
        return Err("Not a stable release.");
    }
    let tag = data["tag_name"]
        .as_str()
        .and_then(|s| s.strip_prefix('v'))
        .ok_or("Invalid release tag.")?;
    let name = asset()?;
    if version(tag)? <= version(CURRENT)? {
        return Ok(json!({"current":CURRENT,"version":tag,"asset":name,"available":false}));
    }
    let entry = data["assets"]
        .as_array()
        .and_then(|items| {
            items
                .iter()
                .find(|a| a["name"] == name && a["state"] == "uploaded")
        })
        .ok_or("Package missing for this platform.")?;
    let size = entry["size"]
        .as_u64()
        .filter(|s| (1..=MAX).contains(s))
        .ok_or("Invalid package size.")?;
    let hash = entry["digest"]
        .as_str()
        .and_then(|s| s.strip_prefix("sha256:"))
        .filter(|h| h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or("Missing release SHA-256.")?;
    Ok(
        json!({"current":CURRENT,"version":tag,"asset":name,"size":size,"digest":hash,"available":true}),
    )
}
#[cfg(not(target_os = "macos"))]
fn write(path: &Path, data: &[u8]) -> std::io::Result<()> {
    let mut file = fs::File::create_new(path)?;
    file.write_all(data)?;
    file.sync_all()
}
#[cfg(not(target_os = "macos"))]
fn install(exe: &Path, package: &[u8]) -> Result<()> {
    let dir = exe
        .parent()
        .ok_or("Missing installation folder.")?
        .join(format!(".mygent-backup-{CURRENT}"));
    let builder = fs::DirBuilder::new();
    #[cfg(unix)]
    let mut builder = builder;
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(&dir).map_err(|_|"Cannot stage here. Use a writable installation folder and check for an existing backup.")?;
    let archive = dir.join("package.tar.gz");
    let new = dir.join("replacement");
    let old = dir.join("previous");
    let result = (|| {
        let failed = "Could not write the update. Verify folder permissions and disk space.";
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            write(&archive, package).map_err(|_| failed)?;
            let mut cmd = Command::new("/usr/bin/tar");
            cmd.env_remove("TAR_OPTIONS")
                .env_remove("GZIP")
                .env("PATH", "/usr/bin:/bin")
                .args(["-xOzf"])
                .arg(&archive)
                .arg("mygent");
            let binary = output(
                &mut cmd,
                MAX,
                "Cannot unpack the verified release with system tar.",
            )?;
            if !binary.starts_with(b"\x7fELF") {
                return Err("Unexpected binary format.");
            }
            write(&new, &binary).map_err(|_| failed)?;
            fs::set_permissions(&new, fs::Permissions::from_mode(0o700)).map_err(|_| failed)?;
            fs::hard_link(exe, &old).map_err(|_| failed)?;
            if fs::rename(&new, exe).is_err() {
                let _ = fs::remove_file(&old);
                return Err(failed);
            }
        }
        #[cfg(windows)]
        {
            if !package.starts_with(b"MZ") {
                return Err("Unexpected binary format.");
            }
            write(&new, package).map_err(|_| failed)?;
            fs::rename(exe, &old).map_err(
                |_| "Windows could not move the active executable. Download the update manually.",
            )?;
            if fs::rename(&new, exe).is_err() {
                fs::rename(&old, exe).map_err(
                    |_| "Restore the previous executable from the .mygent-backup folder.",
                )?;
                return Err(failed);
            }
        }
        Ok(())
    })();
    let _ = fs::remove_file(archive);
    let _ = fs::remove_file(new);
    let _ = fs::remove_dir(dir);
    result
}

#[cfg(target_os = "macos")]
fn reveal_disk_image(version_tag: &str, package: &[u8]) -> Result<Value> {
    use std::os::unix::fs::OpenOptionsExt;

    version(version_tag)?;
    let downloads = std::env::home_dir()
        .ok_or("Cannot find your home folder.")?
        .join("Downloads");
    let stem = asset()?
        .strip_suffix(".dmg")
        .ok_or("Expected a Mac disk image.")?;
    let name = format!("{stem}-{version_tag}.dmg");
    let path = downloads.join(&name);
    let temp = downloads.join(format!(".{name}.{}.part.dmg", std::process::id()));
    let mut file = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(&temp)
        .map_err(|_| "Allow Mygent to save disk images in Downloads.")?;
    let staged: Result<()> = (|| {
        file.write_all(package)
            .and_then(|_| file.sync_all())
            .map_err(|_| "Cannot save disk image.")?;
        drop(file);
        // Verify without mounting, launching or changing Gatekeeper settings.
        output(
            Command::new("/usr/bin/hdiutil")
                .args(["verify", "-quiet"])
                .arg(&temp),
            65536,
            "macOS could not verify the downloaded disk image.",
        )?;
        fs::hard_link(&temp, &path).map_err(
            |_| "Cannot save this image. Check for a previous download with the same name.",
        )?;
        Ok(())
    })();
    let _ = fs::remove_file(&temp);
    staged?;
    let shown = Command::new("/usr/bin/open")
        .arg("-R")
        .arg(&path)
        .status()
        .is_ok_and(|s| s.success());
    Ok(json!({"downloaded":true,"file":name,"revealed":shown,"installed":false}))
}

pub(crate) fn update(request: Value) -> Result<Value> {
    let installed = INSTALLED
        .try_lock()
        .map_err(|_| "An update is in progress.")?;
    if *installed {
        return Err("Restart Mygent to use the installed version.");
    }
    let check = request == json!({});
    if !check
        && (!request["digest"].is_string()
            || !request["version"].is_string()
            || request.as_object().is_none_or(|o| o.len() != 2))
    {
        return Err("Invalid update request.");
    }
    #[cfg(target_os = "linux")]
    {
        // A mounted image is immutable. A sandbox may not even have curl.
        let managed = if Path::new("/.flatpak-info").exists() {
            Some("Flatpak")
        } else if std::env::var_os("APPIMAGE").is_some() {
            Some("AppImage")
        } else {
            None
        };
        if let Some(format) = managed {
            if !check {
                return Err("Install a new package for this distribution.");
            }
            return Ok(json!({"manual":format,"current":CURRENT,"arch":std::env::consts::ARCH}));
        }
    }
    let release = serde_json::from_slice(&fetch(API, 2 * 1024 * 1024)?)
        .map_err(|_| "Invalid release metadata.")?;
    let info = manifest(&release)?;
    if check {
        return Ok(info);
    }
    if info["available"] != true
        || info["version"] != request["version"]
        || info["digest"] != request["digest"]
    {
        return Err("Release changed. Check for updates again.");
    }
    let version = info["version"].as_str().unwrap();
    let size = info["size"].as_u64().unwrap();
    let url = format!(
        "https://github.com/Clawz1N1N/Mygent/releases/download/v{version}/{}",
        asset()?
    );
    let package = fetch(&url, size)?;
    if package.len() as u64 != size || info["digest"] != format!("{:x}", Sha256::digest(&package)) {
        return Err("Release checksum mismatch. Nothing was installed.");
    }
    #[cfg(target_os = "macos")]
    {
        reveal_disk_image(version, &package)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let mut installed = installed;
        let exe = std::env::current_exe().map_err(|_| "Cannot locate the application.")?;
        install(&exe, &package)?;
        *installed = true;
        Ok(json!({"version":version,"installed":true,"restart":true}))
    }
}
pub fn handle(mut req: Request, addr: &str) {
    let has = |name: &'static str, value: &str| {
        req.headers()
            .iter()
            .any(|h| h.field.equiv(name) && h.value.as_str() == value)
    };
    let result = if req.method() != &Method::Post {
        Err((405, "Use POST."))
    } else if !has("Origin", &format!("http://{addr}"))
        || !has("X-Mygent-Client", "desktop-v1")
        || !has("Content-Type", "application/json")
    {
        Err((403, "Open Mygent on this computer."))
    } else if req.body_length().is_none_or(|n| n > 512) {
        Err((400, "Invalid request."))
    } else {
        serde_json::from_reader(req.as_reader().take(513))
            .map_err(|_| (400, "Invalid JSON."))
            .and_then(|r| update(r).map_err(|message| (409, message)))
    };
    let (status, data) = match result {
        Ok(data) => (200, data),
        Err((status, message)) => (status, json!({"error":message})),
    };
    let _ = req.respond(
        Response::from_string(data.to_string())
            .with_status_code(status)
            .with_header(Header::from_bytes("Content-Type", "application/json").unwrap())
            .with_header(Header::from_bytes("Cache-Control", "no-store").unwrap())
            .with_header(
                Header::from_bytes("Cross-Origin-Resource-Policy", "same-origin").unwrap(),
            ),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_requires_fixed_platform_asset_and_digest() {
        let hash = "a".repeat(64);
        let mut release = json!({"draft":false,"prerelease":false,"tag_name":"v99.0.0","assets":[
            {"name":asset().unwrap(),"state":"uploaded","size":20,"digest":format!("sha256:{hash}")}
        ]});
        let info = manifest(&release).unwrap();
        assert_eq!(info["available"], true);
        assert_eq!(info["digest"], hash);
        release["prerelease"] = json!(true);
        assert!(manifest(&release).is_err());
        release["prerelease"] = json!(false);
        release["assets"][0]["name"] = json!("other");
        assert!(manifest(&release).is_err());
        release["assets"][0]["name"] = json!(asset().unwrap());
        release["assets"][0]["digest"] = Value::Null;
        assert!(manifest(&release).is_err());
        release["tag_name"] = json!(format!("v{CURRENT}"));
        assert_eq!(manifest(&release).unwrap()["available"], false);
    }

    #[test]
    fn invalid_inputs_fail_without_network() {
        assert!(version("1.20.0").unwrap() > version("1.9.9").unwrap());
        for tag in ["1.0.0/../x", "1.1", "-1.2.3", "1.0.0-beta", "2.0.01"] {
            assert!(version(tag).is_err());
        }
        assert!(update(json!({"url":"https://example.invalid/"})).is_err());
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn only_replaces_fixture_and_keeps_previous() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../target")
            .join(format!(
                "mygent-update-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
        fs::create_dir(&root).unwrap();
        let path = root.join("fixture");
        write(&path, b"original").unwrap();
        assert!(install(&path, b"broken").is_err());
        assert_eq!(fs::read(&path).unwrap(), b"original");
        #[cfg(windows)]
        let data = b"MZ sample update".as_slice();
        #[cfg(unix)]
        let data = b"\x7fELF sample update";
        #[cfg(windows)]
        let package = data.to_vec();
        #[cfg(unix)]
        let package = {
            write(&root.join("mygent"), data).unwrap();
            let result = Command::new("/usr/bin/tar")
                .current_dir(&root)
                .args(["-czf", "-", "mygent"])
                .output()
                .unwrap();
            assert!(result.status.success());
            result.stdout
        };
        install(&path, &package).unwrap();
        assert_eq!(fs::read(&path).unwrap(), data);
        assert!(install(&path, &package).is_err());
        assert_eq!(
            fs::read(root.join(format!(".mygent-backup-{CURRENT}/previous"))).unwrap(),
            b"original"
        );
        fs::remove_dir_all(root).unwrap();
    }
}
