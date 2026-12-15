# Verification for 0.3.0

This is a preview. The local verification run used Windows and disposable Chromium profiles. Model accounts in screenshots are fictional.

| Surface | Checks completed | Still needs a real environment |
|---|---|---|
| Core and browser | Rust format, Clippy, five Rust tests and 126 Node/browser tests with optional model and worker fixtures enabled. Static shell installation, offline reload, project isolation, OPFS conflicts, reviewed saves, model routing, context compaction and chart interaction. | Safari and Firefox interoperability, assistive technology and long-running use. |
| Local inference | Live Hub search across multiple pages, verified GGUF installation, offline response and constrained dispatcher decisions. Whisper Tiny transcription from a test WAV after going offline. | Device performance, microphone quality, model quality and broad architecture compatibility. |
| Providers | Real Antigravity CLI quota response. Login, race handling, key transfer, usage and generation tested using isolated fixtures. | Real end-user logins and paid generation against each endpoint. |
| Devices | Verified WebRTC pairing, a remote read-only step, a follow-up routed to the primary, reviewed profile and plugin import. Two local pinned mTLS hosts exchanged live events. | Connectivity across WANs, NATs, long sleep and physical devices. |
| Desktop | Windows x64 served the app. Synthetic capture and simulated input checked target validation, scaling, batch execution and stop. Linux musl x64/ARM64 and macOS Intel/Apple Silicon cross-builds. | Native launch and UI automation on both Linux and macOS targets, signing and notarization. The local macOS builds use a cross-linker and SDK stubs. |
| Android | Android build, APK v3 debug signature, packaged browser assets, mobile bridge fixture and service policy checks. | Real Shizuku, root and stock phones, microphone and screen-off power measurements. |
| iOS | Project packaging tests, Swift syntax checks and the local WebDriverAgent bridge against a test runner fixture. | Native signing, physical iPhone, WebDriverAgentRunner, jailbreak variants and an actual LiveContainer guest. |

## Reproduce

After the build steps in the [README](../README.md#build-and-verify), run `node tools/verify.mjs`. It starts the release binary on a temporary port and sets the test URL for the child suite. Use `CHROMIUM_PATH` to select a Chromium executable. Some hardware-independent fixtures require opt-in settings.

- `MYGENT_GGUF` points to the pinned SmolLM2 Q4_K_M GGUF file. `node tools/smoke.mjs --model` downloads the model and tests offline generation in a disposable context.
- `MYGENT_SPEECH_FIXTURE` points to the verified model files plus a short `hello.wav` test sample as described in [speech](speech.md).
- `MYGENT_TEST_CONTROL_PYTHON=1` enables the worker test and `MYGENT_PYTHON` selects a local environment prepared per [desktop control](control-desktop.md).
- `python apps/android/build.py` builds the debug package and `node apps/android/test-bundle.mjs` tests the packaged assets. `python apps/ios/test_lab.py` checks iOS packaging.
- `node tools/build-shell.mjs --pages` emits the static artifact. Set `MYGENT_SITE` to the deployed URL and run `node tools/smoke.mjs` to compare the served cache version and test offline operation.

The hosted CI run can differ in optional fixture coverage. Check [Actions](https://github.com/Clawz1N1N/Mygent/actions) for platform-specific results.
