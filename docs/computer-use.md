# Computer use in Mygent

Open **Screen** or use `/screen`. Preview a shared screen, select an image, or connect the [desktop controller](control-desktop.md). A screenshot can contain private data. Check the frame and selected model before sharing. Manual actions use preview coordinates. A vision model can propose a bounded sequence of clicks, key presses, scrolling or text entry. The host validates the batch and asks for approval. Stop ends the current session.

The optional host binds to loopback, limits a session to one window, expires frames after 30 seconds and consumes each frame once. A batch carries at most eight actions. A persistent Python worker and binary JPEG transfer avoid re-launching the capture stack and repeatedly encoding full frames between the worker and host. Model round trips and user review still contribute to latency. There is no performance parity claim or public comparative benchmark.

Browser screen sharing provides pixels. Desktop input requires the separate host. Android and iOS can offer a reviewed screenshot through their app bridge. [iOS lab](ios-lab.md) uses an independent test session with a signed runner for a designated test app.

## Research

[OpenAI's feature guide](https://learn.chatgpt.com/docs/features/skydive) and [changelog](https://learn.chatgpt.com/docs/changelog) describe Skydive for the ChatGPT desktop experience on Mac. The [Codex configuration source](https://github.com/openai/codex/blob/74d685f14c11ba00b6e2b53e727348cf23be168d/codex-rs/config/src/computer_use.rs) exposes computer-use settings. Our search of the public Codex tree did not locate the proprietary Skydive engine.

We examined independent implementations for design ideas, including [OpenSky's realtime loop](https://github.com/saadkamal/opensky/blob/647fc0ca4ef5788a09e205302eed31bd5a32a4dc/app/realtime.js), [Freefall's capture plan](https://github.com/walidboulanouar/freefall/blob/8921e06d6e568c18507f24c5beaf840bd7038c04/app/Sources/FreefallCore/CapturePlan.swift), [LocalDive's coordinate mapping](https://github.com/EschatiaLabs/localdive/blob/172915adf3fca7b81d9bc7f7838548946fff9958/src/localdive/grounding/_mapping.py) and [OpenDyv's platform capture](https://github.com/OttoOps/opendyv/blob/b45901242f32074e318a56a85aaef025a479ae5f/crates/opendyv-platform/src/capture.rs). Mygent implements its own [frame controller](../apps/web/control.js), [validation](../apps/web/control-core.js) and [window worker](../tools/control-worker.py).
