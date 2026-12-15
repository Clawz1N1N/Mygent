# Hugging Face model catalog

Open the catalog to browse public GGUF repositories. The initial search asks Hugging Face for models with up to **9 billion parameters** and sorts by downloads. Drag the slider or type a value in billions. For example, 0.135 means 135 million parameters. The input accepts increments of 0.001B and extends the slider for larger values. Select **Any size** to include models with missing counts.

## Explore results

- Online search sends the model or author text to Hugging Face after a short typing pause. Press Enter or **Search Hub** to submit immediately. The query also requests the current size range and sort order. You can sort by downloads, likes, ascending or descending parameter count, or name.
- Each scan follows up to five pages of 100 results using the Hub's next-page cursor. **Scan next 500** continues from the last page. **Pause scan** and closing the dialog halt the current search. **Show more** displays more of the matches already loaded without contacting the Hub.
- The scanned count includes duplicate and unavailable rows. Matches count unique public repositories with pinned revisions that pass the local checks. An architecture filter applies to the loaded results. The Hub can report inaccurate counts, particularly for companion vision encoders. Mygent excludes obvious conflicts under a size limit.
- **On device** lists installed models regardless of the online size limit. **Offline examples** lists nine pinned examples only when explicitly selected. Their metadata is bundled but a new installation still needs network access. When offline, the catalog starts on the installed list.

## Install and use

Choose **Choose GGUF file** to inspect available files at the displayed revision. Check the author's model page for licensing and suitability. A parameter count does not tell you the download size or required memory. Compatible text models can be installed from a single GGUF file up to 3 GiB. The public catalog also lists other architectures and tasks that the built-in engine cannot run.

Installing downloads the file from Hugging Face or its CDN without account credentials. The service receives your IP address, search parameters and requested file. Before saving to IndexedDB, Mygent checks the file size, GGUF signature and LFS SHA-256. These checks verify file integrity. Choose a trusted author. Restart interrupted downloads from the beginning.

Use **Set as dispatcher** to select an installed model for routing. **Use in chat** selects it for conversation. **Remove** deletes the local copy. Mobile file export keeps a separate copy outside the browser.

## Offline operation and checks

Installed weights belong to the current browser profile, site and port. Clearing site data or running short of disk space can remove them. Let the app finish caching its offline assets. Local inference uses wllama in a WebAssembly worker with CPU execution. Compatibility depends on architecture, quantization, chat template, WebAssembly SIMD, browser limits and available RAM.

- `npm ci` and `node tools/build-catalog.mjs` bundle the runtime and WebAssembly assets. The runtime includes the MIT license.
- `node tools/build-catalog-data.mjs` updates only the pinned examples. Review revisions and hashes before release.
- `node --test tests/catalog*.mjs` runs metadata, pagination, validation and integrity checks. Set `CHROMIUM_PATH` for the browser interaction test. Set `MYGENT_GGUF` to the local pinned SmolLM2 Q4_K_M file or `hub` for the optional install and offline inference test. Set `MYGENT_LFM3=1` to test the pinned LFM3 model instead.
