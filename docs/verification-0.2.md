# Mygent 0.2.0 · перевірки випуску

[Сайт](https://clawz1n1n.github.io/Mygent/) · [Коміт збірки](https://github.com/Clawz1N1N/Mygent/commit/e3d62b1a723135ade7b1d5afd8f6a6ac17973591) · [GitHub Actions](https://github.com/Clawz1N1N/Mygent/actions/runs/49510634763) · [Контрольні суми](https://github.com/Clawz1N1N/Mygent/releases/download/v0.2.0/SHA256SUMS.txt)

## Пакети

| Середовище | Завантаження | Перевірка |
|---|---|---|
| Windows | [x64](https://github.com/Clawz1N1N/Mygent/releases/download/v0.2.0/Mygent-windows-x64.exe) | Локальний запуск і [CI](https://github.com/Clawz1N1N/Mygent/actions/runs/49510634763/job/152424158948) |
| Linux | [x64](https://github.com/Clawz1N1N/Mygent/releases/download/v0.2.0/Mygent-linux-x64.tar.gz) · [ARM64](https://github.com/Clawz1N1N/Mygent/releases/download/v0.2.0/Mygent-linux-arm64.tar.gz) | Формат ELF, архітектура та вбудовані ресурси. [CI Ubuntu](https://github.com/Clawz1N1N/Mygent/actions/runs/49510634763/job/152424158749) збирає окремий нативний файл |
| macOS | [Apple Silicon](https://github.com/Clawz1N1N/Mygent/releases/download/v0.2.0/Mygent-macos-apple-silicon.tar.gz) · [Intel](https://github.com/Clawz1N1N/Mygent/releases/download/v0.2.0/Mygent-macos-intel.tar.gz) | Формат Mach-O, архітектура і вбудовані ресурси. [Статус нативних тестів](https://github.com/Clawz1N1N/Mygent/actions/runs/49510634763/job/152424158147) |
| Android 14+ | [Тестовий APK](https://github.com/Clawz1N1N/Mygent/releases/download/v0.2.0/Mygent-android-debug.apk) | [Збірка в CI](https://github.com/Clawz1N1N/Mygent/actions/runs/49510634763/job/152424158649), локальний підпис v3, відповідність вебресурсів і перевірка інтерфейсу з імітацією Android |
| iOS 18+ | [Проєкт XcodeGen](https://github.com/Clawz1N1N/Mygent/releases/download/v0.2.0/Mygent-ios-project.zip) | [Попередня компіляція Swift під iOS Simulator](https://github.com/Clawz1N1N/Mygent/actions/runs/49509243300/job/152419354642), тести двох варіантів структури пакета. Для фізичного пристрою потрібен власний підпис |
| Веб | [Архів статичних ресурсів](https://github.com/Clawz1N1N/Mygent/releases/download/v0.2.0/Mygent-web.zip) | [Публікація через Pages](https://github.com/Clawz1N1N/Mygent/actions/runs/49509992682), офлайн-кеш з 40 ресурсів |
| Код | [Повна копія з інструментами](https://github.com/Clawz1N1N/Mygent/releases/download/v0.2.0/Mygent-source.zip) | Знімок Git без приватних ключів та профілів. [Повідомлення авторів](https://github.com/Clawz1N1N/Mygent/releases/download/v0.2.0/NOTICE.txt) |

Усі 12 завантажених на GitHub файлів перевірено за SHA-256. Для Windows порівняйте результат `Get-FileHash .\Mygent-windows-x64.exe -Algorithm SHA256` з відповідним рядком у списку. Для Linux можна використати `sha256sum`, на macOS — `shasum -a 256`. Це попередня версія. Тестування на власних пристроях і перевірка прав залишаються необхідними.

## Що виконували

| Перевірка | Спостереження |
|---|---|
| Локальна збірка Windows | 63 тести Node і Chromium з увімкненою генерацією GGUF, 5 тестів Rust, форматування, Clippy. Окремо перевірено доступ до сайту за двох призупинених завантажень Wasm. |
| Публічна PWA у Chromium | Пошук Qwen3 через Hub при ширині 390 px і сортування за розміром моделі. Фільтр до 9B виключає репозиторій 27B з помилковим числом параметрів візуального компонента. |
| Модель без мережі | Завантаження SmolLM2-135M-Instruct Q4_K_M з Hugging Face, перевірка файла, вимкнення мережі у браузері, перезавантаження, генерація, деталізація токенів. Ця маленька модель інколи дає хибні або повторювані відповіді. Для LFM3 перевірено метадані. |
| Закриття браузера | Перезапуск Chromium із тим самим тестовим профілем без мережі. Доступні 15 навичок Superpowers, статистика текстового файла та Wasm. Окремо перевірено встановлення [плагіна з GitHub](https://raw.githubusercontent.com/Clawz1N1N/Mygent/e3d62b1a723135ade7b1d5afd8f6a6ac17973591/examples/upper.wasm) і його наступний запуск офлайн. |
| Інші рушії | На Windows локальна збірка в WebKit 27.2 пройшла перезавантаження без мережі. Firefox 162 завантажив сторінку з кешу після блокування серверної роздачі файлів, показав каталог і виконав команду. У тестовому WebKit звернення до публічного HTTPS завершилося помилкою перевірки TLS. Це не тест Safari на iPhone. |
| Підписка | `node tools/subscriptions.mjs` з установленим Codex CLI показав псевдонім і два реальні вікна квоти. Прямий дочірній запуск Codex із Rust на тестовому ПК отримав відмову ОС у доступі до тимчасового каталогу. Перемикання при вичерпанні квоти перевірено з двома імітованими профілями. |
| Пряме з’єднання | Два незалежні профілі на одному ПК. WebRTC передав чат і файл. Для TLS перевірено сертифікати, виявлення оновлення, підтвердження імпорту, відсутність дубля і відкликання копії. Мережі різних країн не перевірено. |

Хмарні сховища, Telegram, сторонні платні запити та інші API перевірялися з контрольованими відповідями. Реальні ключі, персональні діалоги та відсотки квоти у скриншоти й архіви випуску не включено. На фізичних пристроях ще потрібно перевірити поведінку WebView, Shizuku, Sui та обох типів встановлення iOS.
