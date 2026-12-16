# Project files and builds

Use **Devices → Project files & builds** on two trusted devices. Pair them through [Live workspace](live-workspace.md), verify the connection and enable live access on both sides. The file transfer uses that same encrypted WebRTC or pinned mTLS link. No cloud copy, model request or shared chat attachment is created.

### Send

1. Choose a recipient by its verified connection. Check the displayed device name on both ends. Establish identity through the paired channel, since names can change.
2. Choose **Choose files for transfer** for one or more files, including binary builds. **Choose folder for transfer** preserves relative paths in browsers offering folder selection. **Select private project files** reads the active project's private workspace, or the personal workspace outside a project. An external folder opened in the file editor requires separate selection here.
3. Inspect the file list and uncheck anything that should stay private. Common credential and model paths, version-control data and dependency trees are excluded. Never assume this catches embedded credentials, differently named weights, sensitive text or archive contents. Installed models are kept in separate stores that this feature never reads.
4. Use **Offer selected files** and confirm. The recipient can see the selected paths, sizes and SHA-256 digests before accepting the file data. Declining or cancelling releases the transfer slot.

### Receive

- Open the device panel to review the list. Only accept builds from a source you trust. Use **Accept files into memory** to receive the data. The reported success means that the receiver verified the complete batch. It does not confirm that the files are saved to persistent storage.
- **Download ZIP** preserves relative paths and bytes. **Save file** saves one file by its basename. Download and naming behavior depends on the browser or WebView. Review binaries before running them. Received files are never launched, installed or passed to the model automatically.
- **Import text into this project** copies UTF-8 text into a new `Received-…` directory under the active private workspace. It accepts up to 1 MiB per file and 6 MiB total. Use the ZIP for mixed text and binary batches. An interrupted import can leave partial copies inside the new directory. The original project files stay intact.
- **Discard files** releases the inbox. Save downloads before closing the tab. An interrupted transfer must be offered again. Empty directories, permissions, timestamps and symbolic links are not preserved.

### Limits and protocol

Each tab supports one incoming and one outgoing batch. Limit each batch to 2,000 files, 256 MiB per file, 512 MiB total and a 256 KiB manifest. The browser must be able to hash a whole file and retain the batch. Use smaller batches on memory-constrained devices. The direct connection's original quick-send control still has its separate 5 MiB limit.

Each transfer ID belongs to one verified live session. The sender hashes each file with SHA-256, hashes the manifest and sends it in 16 KiB frames. Only an acceptance from the chosen session triggers payload transmission. The sender keeps at most 32 unacknowledged data frames and the receiver checks offsets, total size, manifest digest and every file digest. Any mismatch rejects the batch before downloads become available. Portable path checks reject traversal, Windows device names, duplicate paths and file-directory conflicts. Review expires after three minutes. A data transfer times out after a minute of inactivity. A digest protects integrity during transport. A malicious source can still offer dangerous files.

Protocol and archive cases are in `tests/peer-files.mjs`. The integration scenario in `tests/live-workspace.mjs` covers two browser clients, an encrypted build transfer, local model exclusion and a declined automatic sync followed by an approved manual import.
