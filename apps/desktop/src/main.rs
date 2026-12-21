#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]
mod codex;
mod shell;
mod update;
use include_dir::{Dir, include_dir};
use std::io::{Read, Write};
use std::process::Command;
use tiny_http::{Header, Method, Response, Server};

static WEB: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/../web");
static INDEX: std::sync::OnceLock<String> = std::sync::OnceLock::new();
fn mime(path: &str) -> Option<&'static str> {
    match path.rsplit('.').next()? {
        "html" => Some("text/html; charset=utf-8"),
        "css" => Some("text/css"),
        "js" => Some("text/javascript"),
        "json" => Some("application/json"),
        "svg" => Some("image/svg+xml"),
        "wasm" => Some("application/wasm"),
        "webmanifest" => Some("application/manifest+json"),
        "txt" => Some("text/plain; charset=utf-8"),
        _ => None,
    }
}
fn open_browser(url: &str) {
    #[cfg(target_os = "windows")]
    let mut cmd = Command::new("explorer.exe");
    #[cfg(target_os = "macos")]
    let mut cmd = Command::new("open");
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let mut cmd = Command::new("xdg-open");
    let _ = cmd.arg(url).spawn();
}
fn serve(
    port: u16,
    open: bool,
    bridge: bool,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let bind = format!("127.0.0.1:{port}");
    let server = Server::http(&bind)?;
    let addr = server.server_addr().to_string();
    let url = format!("http://{addr}/");
    println!(
        "Mygent {} • {url}\nCtrl+C — завершити",
        env!("CARGO_PKG_VERSION")
    );
    if bridge {
        println!(
            "Увімкнено доступ через локальний Codex CLI. Генерація використовує квоту ChatGPT."
        )
    }
    std::io::stdout().flush()?;
    if open {
        open_browser(&url)
    }
    // Two large Wasm responses may be paused by the browser while it loads
    // modules for the page. Keep independent workers for the small resources.
    std::thread::scope(|scope| {
        for _ in 0..6 {
            scope.spawn(|| respond(&server, &addr, bridge));
        }
    });
    Ok(())
}
fn respond(server: &Server, addr: &str, bridge: bool) {
    for req in server.incoming_requests() {
        let Some(path) = req
            .url()
            .split('?')
            .next()
            .and_then(|v| v.strip_prefix('/'))
        else {
            let _ = req.respond(Response::empty(400));
            continue;
        };
        let path = if path.is_empty() { "index.html" } else { path };
        let local = req
            .headers()
            .iter()
            .any(|h| h.field.equiv("Host") && h.value.as_str() == addr);
        if local && bridge && path.starts_with("bridge/") {
            codex::handle(req, addr);
            continue;
        }
        if local && path == "update" {
            update::handle(req, addr);
            continue;
        }
        if !local
            || !matches!(req.method(), Method::Get | Method::Head)
            || path.contains(['/', '\\'])
        {
            let _ = req.respond(Response::empty(403));
            continue;
        }
        if let (Some(file), Some(content_type)) = (WEB.get_file(path), mime(path)) {
            let header =
                |name: &'static str, val: &'static str| Header::from_bytes(name, val).unwrap();
            // Apply the host marker to both navigation and offline cache requests.
            let data = if path == "index.html" {
                INDEX
                    .get_or_init(|| {
                        file.contents_utf8().expect("UTF-8 index").replacen(
                            "<html ",
                            if cfg!(target_os = "linux")
                                && std::path::Path::new("/.flatpak-info").exists()
                            {
                                "<html data-desktop-host data-flatpak "
                            } else {
                                "<html data-desktop-host "
                            },
                            1,
                        )
                    })
                    .as_bytes()
            } else {
                file.contents()
            };
            let response = Response::new(200.into(), vec![], data, Some(data.len()), None)
                .with_header(header("Content-Type", content_type))
                .with_header(header("Cache-Control", "no-cache"))
                .with_header(header("X-Content-Type-Options", "nosniff"))
                .with_header(header("X-Frame-Options", "DENY"))
                .with_header(header("Cross-Origin-Resource-Policy", "same-origin"))
                .with_header(header("Referrer-Policy", "no-referrer"));
            let _ = req.respond(response);
        } else {
            let _ = req.respond(Response::empty(404));
        }
    }
}
fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let mut args = std::env::args().skip(1);
    match args.next().as_deref() {
        // Use the desktop portal in Flatpak. Its sandbox cannot start a
        // second, independently downloaded Chromium sandbox.
        #[cfg(target_os = "linux")]
        None if std::path::Path::new("/.flatpak-info").exists() => serve(17347, true, false),
        None => {
            let result = shell::open();
            #[cfg(windows)]
            if std::env::var_os("MYGENT_WEBVIEW_TEST").is_none()
                && let Err(ref error) = result
            {
                shell::show_error(&error.to_string());
            }
            result
        }
        #[cfg(windows)]
        Some("check-runtime") => shell::check_runtime(),
        Some("desktop-update") => {
            let request = serde_json::from_reader(std::io::stdin().take(1024))?;
            let result = update::update(request).unwrap_or_else(|e| serde_json::json!({"error":e}));
            println!("{result}");
            Ok(())
        }
        Some("codex") => serve(17347, true, true),
        Some("serve-codex") => serve(
            args.next().map(|s| s.parse()).transpose()?.unwrap_or(17347),
            false,
            true,
        ),
        Some("serve") => serve(
            args.next().map(|s| s.parse()).transpose()?.unwrap_or(17347),
            false,
            false,
        ),
        Some("kernel") => {
            let mut input = Vec::new();
            std::io::stdin()
                .take(mygent_kernel::MAX_REQUEST as u64 + 1)
                .read_to_end(&mut input)?;
            let output = mygent_kernel::dispatch(&input);
            std::io::stdout().write_all(&output)?;
            if serde_json::from_slice::<serde_json::Value>(&output)?
                .get("error")
                .is_some()
            {
                std::process::exit(1)
            }
            Ok(())
        }
        Some("--version") => {
            println!(
                "Mygent {} • ABI {}",
                env!("CARGO_PKG_VERSION"),
                mygent_kernel::kernel_version()
            );
            Ok(())
        }
        _ => {
            println!(
                "mygent             відкрити локальний клієнт\nmygent codex       увімкнути локальний міст ChatGPT\nmygent serve [порт]    статичні файли лише на 127.0.0.1\nmygent kernel      запит JSON через stdin"
            );
            Ok(())
        }
    }
}
