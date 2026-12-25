# Перевірка збірки Mygent 0.2

15 грудня 2026 року. Пакети зберігаються в локальному каталозі `dist/0.2.0`. У Git зафіксовано джерела, обидва lockfile та готові вебресурси. Приватний тестовий ключ Android, каталоги target, dist і node_modules не потрапляють у Git.

| Платформа | Що перевірено | Що залишається |
|---|---|---|
| Windows x64 | Release exe, loopback-роздача, CLI, однаковий digest 1 000 подій у Rust і Wasm, Chromium | Підпис видавця, доступ реального Codex із дочірнього процесу хоста |
| Linux x64 і ARM64 | Окремі musl-бінарники типу ELF, відповідні Machine 62 та 183, розпакування й збіг ресурсів | Запуск на обох архітектурах, перевірка xdg-open |
| macOS Intel і Apple Silicon | Mach-O executable, CPU 0x1000007 та 0x100000c, LC_MAIN, libSystem.B.dylib, вебресурси | Реальний Mac, підпис і нотаризація, перевірка сумісності системних символів |
| Android 12+ | Rune ARM64 на Infinix HOT 12 Play NFC, Android 12. Перевірено встановлення та оновлення APK v3, збереження історії, пряме з’єднання через Wi-Fi, відповіді Codex та Antigravity, каталог OpenCode Go, Microsoft Learn MCP, імпорт навички й браузер. | Доступ до файлів через SAF, системні діалоги й фонове виконання. Потрібна перевірка Shizuku і Sui на телефонах |
| iOS 18+ | Збірка Xcode для симулятора на GitHub Actions, перевірка двох макетів пакета | Підпис, тести WKWebView, звичайний пристрій та окремий привілейований профіль |
| Статична PWA | Chromium desktop і ширина 375, Service Worker, повторне відкриття офлайн, спільні модулі | Safari, Firefox, локальний AI на різних пристроях, сторонні CORS |
| Мережа | Два окремі профілі Chromium на одному ПК, відхилення до контакту, збіг коду, передача тексту та файла кількома блоками, два окремі профілі mTLS | Дві фізичні мережі, доступність за NAT, аудит криптографії й автоматичне повторне приєднання |

## Результат контрольного прогону

`cargo test --workspace` виконав 5 тестів. `cargo clippy --workspace --all-targets -- -D warnings` і форматування пройшли. `node tools/verify.mjs` виконав 63 тести без пропусків з MYGENT_GGUF. Окрема перевірка `node apps/android/test-bundle.mjs` прочитала файли підписаного APK і пройшла у Chromium. Браузерні тести охоплюють також вибір 15 навичок Superpowers, виконання скомпільованого плагіна, ізоляцію старого діалогу та явне відновлення через `/resume`.

У тестах інтеграцій використано локальні процеси-фікстури та контрольовані HTTP-відповіді. Стороннім моделям не відправляли тестових чатів, не завантажували резервні копії до реальних акаунтів і не надсилали повідомлень у Telegram. Окремо виконано лише реальну перевірку входу й квоти офіційного Codex CLI. Для тесту локальної генерації завантажено SmolLM2 з Hugging Face. Попередження компілятора про пропуск cdylib для musl стосується бібліотечного формату. Виконувані файли отримали ядро через rlib.

## Кроскомпіляція з Windows

Ці команди відтворюють локальні пакети. Звичайна нативна збірка на відповідному хості не потребує адаптера лінкера. Перед кроскомпіляцією підготуйте вебресурси за [README](../README.md).

```powershell
rustup target add x86_64-unknown-linux-musl aarch64-unknown-linux-musl
$env:CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER = 'rust-lld'
$env:CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER = 'rust-lld'
cargo build -p mygent --release --target x86_64-unknown-linux-musl --target aarch64-unknown-linux-musl
```

Для macOS застосовано описи експорту libSystem із дистрибутива Zig 0.14.1 і лінкер Rust. Цей метод дозволив отримати обидва файли без Apple SDK. Збірка виводить попередження про відсутній xcrun. У жодному пакеті немає SDK чи приватного сертифіката.

```powershell
rustup target add aarch64-apple-darwin x86_64-apple-darwin
python -m pip install --no-deps --target ./target/macos-sdk ziglang==0.14.1
rustc --edition 2024 tools/darwin-link.rs -o target/darwin-link.exe
$env:MYGENT_LLD = "$(rustc --print sysroot)/lib/rustlib/x86_64-pc-windows-msvc/bin/rust-lld.exe"
$env:MYGENT_TBD = (Resolve-Path target/macos-sdk/ziglang/lib/libc/darwin).Path
$env:MACOSX_DEPLOYMENT_TARGET = '13.0'
$env:RUSTFLAGS = '-C linker-flavor=ld64.lld -C linker=' + (Resolve-Path target/darwin-link.exe).Path
cargo build -p mygent --release --target aarch64-apple-darwin --target x86_64-apple-darwin
```

Виконуйте блок macOS в окремій сесії PowerShell. Для цього прикладу робоча тека не повинна містити пробілів. Для формування дистрибутива з чистої сесії виконайте `python tools/package.py`. Перед поширенням за межами власних пристроїв потрібна повторна перевірка ліцензій, ключів підпису і всіх цільових ОС.
