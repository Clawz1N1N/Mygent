use std::{env, path::PathBuf, process::Command};

fn main() {
    println!("cargo::rerun-if-changed=shell");
    println!("cargo::rustc-check-cfg=cfg(webview_fallback)");
    println!("cargo::rerun-if-changed=../web");
    println!("cargo::rerun-if-changed=mygent.ico");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    let output = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    println!("cargo::rerun-if-env-changed=MYGENT_WINDOWS_FALLBACK");
    if let Some(dir) = env::var_os("MYGENT_WINDOWS_FALLBACK") {
        let path = PathBuf::from(dir)
            .canonicalize()
            .expect("Build the Windows fallback first");
        assert!(path.join("MygentView.exe").is_file());
        println!("cargo::rerun-if-changed={}", path.display());
        println!("cargo::rustc-cfg=webview_fallback");
    }
    let res = output.join("mygent.res");
    let script = output.join("mygent.rc");
    let version = env!("CARGO_PKG_VERSION");
    let numeric = version.replace('.', ",");
    std::fs::write(
        &script,
        format!(
            r#"
1 ICON "mygent.ico"
1 VERSIONINFO
FILEVERSION {numeric},0
PRODUCTVERSION {numeric},0
FILEOS 0x40004
FILETYPE 1
BEGIN
 BLOCK "StringFileInfo"
 BEGIN
  BLOCK "040904b0"
  BEGIN
   VALUE "CompanyName", "Mygent"
   VALUE "FileDescription", "Mygent"
   VALUE "FileVersion", "{version}"
   VALUE "ProductName", "Mygent"
   VALUE "ProductVersion", "{version}"
  END
 END
 BLOCK "VarFileInfo"
 BEGIN
  VALUE "Translation", 0x409, 1200
 END
END
"#
        ),
    )
    .unwrap();
    let kits = PathBuf::from(env::var_os("ProgramFiles(x86)").unwrap_or_default())
        .join("Windows Kits/10/bin");
    let rc = std::fs::read_dir(kits)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path().join("x64/rc.exe"))
        .filter(|p| p.is_file())
        .max()
        .unwrap_or_else(|| "rc.exe".into());
    let status = Command::new(rc)
        .arg("/nologo")
        .arg("/fo")
        .arg(&res)
        .arg(script)
        .status()
        .expect("Windows SDK resource compiler required");
    assert!(status.success(), "Could not build Mygent icon");
    println!("cargo:rustc-link-arg-bin=mygent={}", res.display());
}
