# Tokenade for Mygent

The switch in the chat header installs the bundled plugin on first use. It is off in other chats until enabled. It also appears in **Plugins → Modules and plugins → Installed plugins**. The GitHub import screen for [pi-infected/tokenade](https://github.com/pi-infected/tokenade) offers this same reviewed adapter. Its binary is pinned to the version of Mygent on this device. A newer repository revision alone cannot replace executable code. No provider CLI, account settings or external hooks are changed.

This edition uses [Tokenade's Rust fold logic at a3c0795](https://github.com/pi-infected/tokenade/tree/a3c07953fc71ca9e38d80735465674a35a458a9e/crates/tk-fold/src), copyright Paul Irolla, under the [MIT option](../../apps/web/tokenade-license.txt). The upstream workspace offers MIT OR Apache-2.0. The excerpts in `fold.rs` cover verdict classification, run deduplication and the delivery threshold. Mygent adapts them for its isolated Wasm ABI and adds these operations.

- Fold repeated lines and long sequences of successful tests in Agent tool outputs. Minify formatted JSON without rewriting numbers or string values.
- Use a turn-local reference for compacted observations. A model can request original text in chunks with the expand action. References disappear after the turn, with no persistent tool log. Expansion consumes the ordinary agent action budget.
- On each chat model request, replace only repeated long assistant messages already present verbatim in that recipient's current context. This includes sequential or parallel workers using the chat turn. User messages, system instructions, original chat storage and separate workers' data remain intact.
- The displayed character reduction is gross, before protocol overhead, expansion and tokenizer differences. It is not a billing estimate. A turn without enough repeated material can have no savings.

Only tool results of 256 characters through 64 KiB are eligible. The delivery gate must reduce the normally available observation by at least 10 percent including reference text. Large results outside that window retain Mygent's usual 12,000-character preview. CLI-only tools such as OCR, crawling, semantic indexes and command interception are outside this adapter.

## Build and verify

From the repository root with a Rust toolchain targeting wasm32-unknown-unknown, run `node plugins/tokenade/build.mjs`. Check the printed SHA-256 against the pin in `apps/web/tokenade.js` before updating the offline shell. Set CHROMIUM_PATH to the test browser executable and run `node --test tests/tokenade.mjs`. The compatibility test builds an isolated Claude-format package based on the upstream Read/Grep/Glob PostToolUse contract and installs its portable module in Mygent. Foreign shell hooks stay inert.
