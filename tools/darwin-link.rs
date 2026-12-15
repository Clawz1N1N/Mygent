//! Build-only Windows adapter for rust-lld's GNU response-file parsing on Mach-O.
use std::{env, fs, process::Command};
fn main() {
    let mut cmd = Command::new(env::var_os("MYGENT_LLD").unwrap());
    cmd.args(["-flavor", "darwin"]);
    let sys = env::var("MYGENT_TBD").unwrap().replace('\\', "/");
    cmd.arg(format!("-L{sys}"));
    for raw in env::args().skip(1) {
        if let Some(path) = raw.strip_prefix('@') {
            let bytes = fs::read(path).unwrap();
            let s = if bytes.starts_with(&[255, 254]) {
                String::from_utf16(
                    &bytes[2..]
                        .chunks_exact(2)
                        .map(|c| u16::from_le_bytes([c[0], c[1]]))
                        .collect::<Vec<_>>(),
                )
                .unwrap()
            } else {
                String::from_utf8(bytes).unwrap()
            };
            let fixed = s
                .replace('\\', "/")
                .replace("\"-lc\"", "\"-lSystem\"")
                .replace("\"-lm\"", "\"-lSystem\"");
            let dst = format!("{path}.darwin");
            fs::write(&dst, fixed).unwrap();
            cmd.arg(format!("@{dst}"));
        } else if !matches!(raw.as_str(), "-lc" | "-lm" | "-flavor" | "darwin") {
            cmd.arg(raw.replace('\\', "/"));
        }
    }
    std::process::exit(cmd.status().unwrap().code().unwrap_or(1));
}
