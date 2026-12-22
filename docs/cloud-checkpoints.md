# Cloud checkpoints

Use **Backups** to connect Google Drive, OneDrive, Dropbox or a WebDAV folder. Use an access token scoped to the intended account and a separate passphrase of at least 12 characters. Mygent writes inside `Mygent/`. Each conversation needs its own opt-in. Never include secrets in prompts, files, or endpoint URLs. Checkpoints can contain model inputs and outputs. Local model weights and service credentials are outside the checkpoint format.

## Choose what moves

After an unlocked check finds new chat checkpoints, Mygent offers a project review when the client is idle. **Restore changes** opens it again. **Browse cloud copies** includes previously reviewed snapshots. Select a whole project, individual conversations, or specific parts of each checkpoint. An activity log can contain messages, prompts and attached source even when you exclude the conversation. Select files alone to keep that text out of a transfer.

**Upload projects** creates separate encrypted copies. The automatic chat switch asks once which parts to include in future updates. Later changes to selected paths are included. Confirm additions to the file set separately. Restored conversations stay inactive. When a destination project already exists, you can add separate copies to it. The web client keeps incoming files in a new folder in that case. Rune retains the files with the imported chat for review.

Large cloud collections are reviewed in bounded batches. Use individual review for remaining copies. Skipping a checkpoint leaves the original available. A changed automatic backup still requires conflict review before writing again.

## Data exchange

- `chat-<32 lowercase hex digits>.json` and `settings.json` use the same envelope in both clients. JSON is compressed with gzip, then encrypted with AES-256-GCM, PBKDF2-HMAC-SHA256 (600,000 iterations), a fresh 16-byte salt, a 12-byte nonce and `mygent-checkpoint-v1` as authenticated format data. The maximum envelope size is 8 MiB and the decoded limit is 24 MiB.
- A restore creates a separate conversation. Archived events are data. They cannot run tools or activate agents. A pending Rune request returns to the draft. For both clients use an alternating conversation of up to 20,000 messages and files of up to 128 KiB each. Rune can review up to 500 imported files totalling 5 MiB, including nested relative paths. Save as writes a copy with the file name only. Rune can initially attach 16 files. Larger individual web files require the web client for recovery. Clients retain different views of historical event metadata.
- **Back up settings** writes appearance and agent prompts explicitly marked for cloud backup. Review any remote changes before applying them. Imported prompts wait for review. The web client's existing full workspace export is separate.
- The web client checks remembered access on startup. Rune remembers the destination. Unlock to check it, or configure the native process with `MYGENT_CLOUD_URL` set to the exact destination (`google`, `onedrive`, `dropbox`, or `dav+https://host/path`), `MYGENT_CLOUD_TOKEN` and `MYGENT_CLOUD_PASSPHRASE` on a trusted machine. Avoid shell history. A device with no configured destination needs an initial connection.
- For older Rune archives choose **WebDAV · earlier Rune backups**. Existing `index.mgb` and versioned objects remain readable. Import as a new chat and opt in to the shared format if desired. The earlier backend has different storage characteristics and does not query quotas.

## Storage and rate limits

These are service policies and can change. A storage quota is distinct from a request rate or daily transfer allowance. Mygent never guesses the latter from free space.

- [Google Drive limits](https://developers.google.com/workspace/drive/api/guides/quotas) depend on project and operation. Listing, editing and downloading can cost different numbers of quota units. Google Workspace also documents a 750 GB per-user daily upload and copy limit. Mygent checks `about.storageQuota`, comparing the encrypted envelope with limit minus usage where available. A missing limit means capacity is unknown.
- [OneDrive](https://learn.microsoft.com/graph/api/resources/quota) reports remaining bytes. [Graph throttling](https://learn.microsoft.com/graph/throttling) can return HTTP 429 and a Retry-After delay. Temporary download URLs receive no Graph bearer token.
- [Dropbox](https://developers.dropbox.com/dbx-performance-guide) does not publish a universal request rate. The app reads `users/get_space_usage` and distinguishes individual and team allocation. Chat writes are serialized to reduce namespace contention.
- [WebDAV quota properties](https://www.rfc-editor.org/rfc/rfc4331) are optional. Mygent requests `quota-available-bytes` while listing the collection. Rune requires strong ETags to replace shared WebDAV files.

The web client caches the capacity check for a minute, conservatively deducts uploaded bytes, coalesces changes while a write is pending and backs off on throttling. Rune checks capacity for each new upload and retries short throttles off the UI thread. A reported shortage stops the write. Where quota information is unavailable the server remains authoritative. Capacity can change during a transfer. Provider version history and trash may still consume space. The app never frees space by silently deleting user files.

Rune verifies that the current passphrase can open a previous session’s chat before its first replacement. The clients check provider revisions before replacing a checkpoint. Dropbox revisions, Graph conditions and WebDAV ETags provide additional conflict checks. Drive has a race window between comparing metadata and completing an upload. Use one active writer per chat. A full reconciliation after an interrupted transfer is safer than replaying an ambiguous write.
