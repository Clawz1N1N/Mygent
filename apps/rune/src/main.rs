#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]
fn main() {
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--version")) {
        println!(
            "Mygent Rune {}",
            option_env!("MYGENT_RUNE_VERSION").unwrap_or(env!("CARGO_PKG_VERSION"))
        );
        return;
    }
    mygent_ui::start();
}
