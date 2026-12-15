# Voice input

Choose **Settings → Voice input → Download model**. Mygent downloads seven public files from [Whisper Tiny on Hugging Face](https://huggingface.co/onnx-community/whisper-tiny/tree/ff4177021cc41f7db950912b73ea4fdf7d01d8e7) only after you request the download. The multilingual int8 model, tokenizer and metadata total about 42 MiB. Mygent checks each file’s byte count and SHA-256 before saving the set to IndexedDB.

Tap the microphone, allow audio capture, speak, then tap stop. Recording ends after 30 seconds. Cancel discards a recording. If the browser or embedded web view lacks microphone access, choose a supported audio file up to 8 MiB and 30 seconds. Choose a spoken language if automatic detection struggles with a short clip. Ukrainian and English are supported.

The bundled Transformers.js and ONNX Runtime Web run on the CPU in a dedicated worker. The installed model works offline. No microphone audio goes to a transcription service. Mygent adds the transcript to your draft for review. Sending that draft uses the selected chat profiles. Recognition can mishear names, numbers and quiet speech.

**Remove voice model** clears the local model. Clearing browser data or storage eviction also removes it. For persistent use, allow local site storage. Use a modern browser with WebAssembly SIMD, Web Audio and workers, plus HTTPS or localhost for microphone access. Some embedded web views may require importing an audio file.

## Development

- `npm run build:speech` rebuilds the browser runtime from the pinned package.
- `node --test tests/speech.mjs` checks the manifest and corruption handling.
- For a real offline test, set `CHROMIUM_PATH` and point `MYGENT_SPEECH_FIXTURE` to the pinned model files, preserving the `onnx` folder, plus a short English `hello.wav` containing “hello”. Run `node --test tests/speech-offline.mjs`. The test redirects model downloads to that local fixture, reloads offline, runs transcription and checks cancellation and removal.

The runtime includes [Transformers.js](https://github.com/huggingface/transformers.js) under Apache 2.0 and [ONNX Runtime](https://github.com/microsoft/onnxruntime) under MIT. The model weights are downloaded separately.
