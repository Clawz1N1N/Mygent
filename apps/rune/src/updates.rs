//! Package jobs set MYGENT_RUNE_PACKAGE and MYGENT_RUNE_VERSION for this target.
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
pub fn check() -> Result<Option<Update>, String> {
    let Some(asset) = option_env!("MYGENT_RUNE_PACKAGE") else {
        return Ok(None);
    };
    if !matches_target(asset) {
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
    let info = release::latest(&data, current, asset)?;
    let Some(version) = info["version"].as_str() else {
        return Ok(None);
    };
    Ok(Some(Update {
        version: version.into(),
        notes: info["notes"].as_str().unwrap_or_default().into(),
        asset: asset.into(),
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
