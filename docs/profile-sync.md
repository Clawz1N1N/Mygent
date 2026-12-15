# Workspace transfer

Transfer a profile only between devices you trust. The receiver previews counts before applying a snapshot. The portable JSON profile is limited to 4 MiB measured as UTF-8. A larger profile is rejected as a whole.

The import creates local project and chat IDs and preserves their links. Imported chats are archives. Their messages are shown as text and excluded from model context until you explicitly resume an archive. An identical transfer is skipped, even if you later removed an imported copy. A changed snapshot can add a new copy of a changed chat. There is no automatic deletion or overwrite of local chats.

| Data | What the receiver gets |
| --- | --- |
| Chat, project and shared notes | A review queue. Open **Review imported notes and instructions** in the device hub. Read each item before choosing **Append and reload** or **Discard**. |
| Shared instructions | A separate review item. Existing instructions stay intact. Save drafts before reloading. |
| Skills | Inactive text copies. Select and save a trusted skill in **Skills** to activate it. |
| Theme and language | Preferences apply only where no local preference exists. |
| Remote API profiles | Disabled profiles with provider, label, HTTPS base URL, model ID and capability settings. Credentials and backup routing are excluded. |
| MCP servers | Saved addresses only. No connections, bearer tokens or automatic tool calls. A loopback address always refers to the receiving device. |

The profile excludes local model profiles and weights, speech models, installed code, CLI and OAuth sessions, API keys, account selection, spending counters and active tool state. Any separate key-sharing flow requires its own approval.

Chat text, prior responses, text attachments, notes, skill bodies, instructions and endpoint paths may contain sensitive information you entered yourself. Review them before sending. The transfer does not search free text for secrets. Imported data is stored in the receiving browser profile. The profile serializer does not encrypt files or authenticate peers. Use the paired transfer flow.
