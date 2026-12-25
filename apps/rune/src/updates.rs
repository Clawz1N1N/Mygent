//! The distribution job opts in. One GUI can serve different package formats.
//! Never send development builds to an unrelated package.
#[cfg(not(target_arch = "wasm32"))]
#[path = "../../desktop/src/release.rs"]
mod release;

#[derive(Clone, Debug)]
pub struct Update {
    pub version: String,
    pub notes: String,
    pub asset: String,
    pub url: String,
}

#[cfg(not(target_arch = "wasm32"))]
fn matches_target(asset: &str) -> bool {
    let arch = match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        _ => return false,
    };
    match std::env::consts::OS {
        "windows" => ["exe", "msi"]
            .iter()
            .any(|suffix| asset == format!("Mygent-windows-{arch}.{suffix}")),
        "macos" => {
            asset
                == if arch == "x64" {
                    "Mygent-macos-intel.dmg"
                } else {
                    "Mygent-macos-apple-silicon.dmg"
                }
        }
        "linux" => ["AppImage", "flatpak", "tar.gz"]
            .iter()
            .any(|suffix| asset == format!("Mygent-linux-{arch}.{suffix}")),
        "android" => matches!(
            asset,
            "Mygent-android-debug.apk" | "Mygent-android-release.apk"
        ),
        "ios" => matches!(asset, "Mygent-ios-unsigned.ipa" | "Mygent-ios-signed.ipa"),
        _ => false,
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn package_name(os: &str, arch: &str, kind: &str) -> Option<String> {
    let cpu = match arch {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        _ => return None,
    };
    match (os, kind) {
        ("windows", "msi" | "exe") | ("linux", "AppImage" | "flatpak" | "tar.gz") => {
            Some(format!("Mygent-{os}-{cpu}.{kind}"))
        }
        ("macos", _) => Some(
            if cpu == "x64" {
                "Mygent-macos-intel.dmg"
            } else {
                "Mygent-macos-apple-silicon.dmg"
            }
            .into(),
        ),
        _ => None,
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn current_asset() -> Option<String> {
    let package = option_env!("MYGENT_RUNE_PACKAGE")?;
    if package != "desktop" {
        return Some(package.to_owned());
    }
    let kind = match std::env::consts::OS {
        "windows" => std::env::var("MYGENT_RUNE_FORMAT").ok()?,
        "linux" if std::env::var("FLATPAK_ID").as_deref() == Ok("io.github.Clawz1N1N.Mygent") => {
            "flatpak".into()
        }
        "linux" if std::env::var_os("APPIMAGE").is_some() => "AppImage".into(),
        "linux" => "tar.gz".into(),
        "macos" => "dmg".into(),
        _ => return None,
    };
    package_name(std::env::consts::OS, std::env::consts::ARCH, &kind)
}

#[cfg(all(test, not(target_arch = "wasm32")))]
#[test]
fn package_selection_separates_hosts_and_architectures() {
    for (os, arch, kind, expected) in [
        ("windows", "x86_64", "exe", "Mygent-windows-x64.exe"),
        ("windows", "x86_64", "msi", "Mygent-windows-x64.msi"),
        (
            "linux",
            "aarch64",
            "AppImage",
            "Mygent-linux-arm64.AppImage",
        ),
        ("linux", "x86_64", "flatpak", "Mygent-linux-x64.flatpak"),
        ("linux", "aarch64", "tar.gz", "Mygent-linux-arm64.tar.gz"),
        ("macos", "x86_64", "dmg", "Mygent-macos-intel.dmg"),
        ("macos", "aarch64", "dmg", "Mygent-macos-apple-silicon.dmg"),
    ] {
        assert_eq!(package_name(os, arch, kind).as_deref(), Some(expected));
    }
    assert!(package_name("windows", "x86_64", "tar.gz").is_none());
    assert!(package_name("linux", "unknown", "AppImage").is_none());
}

#[cfg(not(target_arch = "wasm32"))]
pub fn check() -> Result<Option<Update>, String> {
    let Some(asset) = current_asset() else {
        return Ok(None);
    };
    if !matches_target(&asset) {
        return Err("Package does not match the current platform.".into());
    }
    let current = option_env!("MYGENT_RUNE_VERSION").unwrap_or(env!("CARGO_PKG_VERSION"));
    let client: ureq::Agent = ureq::Agent::config_builder()
        .max_redirects(0)
        .timeout_global(Some(std::time::Duration::from_secs(15)))
        .build()
        .into();
    let mut response = client
        .get(release::API)
        .header("User-Agent", "Mygent-Rune-Updater")
        .call()
        .map_err(|_| "GitHub Releases is unavailable.")?;
    let data = response
        .body_mut()
        .with_config()
        .limit(release::MAX_METADATA)
        .read_json()
        .map_err(|_| "Invalid release metadata.")?;
    let info = release::latest(&data, current, &asset)?;
    let Some(version) = info["version"].as_str() else {
        return Ok(None);
    };
    Ok(Some(Update {
        version: version.into(),
        notes: info["notes"].as_str().unwrap_or_default().into(),
        asset,
        url: release_url(version),
    }))
}

#[cfg(not(target_arch = "wasm32"))]
fn release_url(version: &str) -> String {
    format!("https://github.com/Clawz1N1N/Mygent/releases/tag/v{version}")
}

#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
pub fn open(update: &Update) -> Result<(), String> {
    release::version(&update.version)?;
    if !matches_target(&update.asset) || update.url != release_url(&update.version) {
        return Err("Invalid update link.".into());
    }
    #[cfg(target_os = "linux")]
    let mut cmd = std::process::Command::new("/usr/bin/xdg-open");
    #[cfg(target_os = "macos")]
    let mut cmd = std::process::Command::new("/usr/bin/open");
    #[cfg(windows)]
    let mut cmd = std::process::Command::new(
        std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or("Missing system directory")?)
            .join("explorer.exe"),
    );
    cmd.arg(&update.url)
        .spawn()
        .map(|_| ())
        .map_err(|_| "Could not open GitHub Releases.".into())
}

#[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
pub fn open(update: &Update) -> Result<(), String> {
    Err(format!("Use your original installer. {}", update.url))
}
