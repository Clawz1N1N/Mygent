# Browser workspace

Open **+ → Files and terminal** in the composer. A private directory belongs to the current project or the personal workspace outside projects. Changes persist in the browser profile. Export important files separately before deleting a project or clearing site data. Devices and even different ports on the same computer have different origins.

**Open folder** uses the browser's directory picker where available. Grant access only to a dedicated workspace. **Project files** switches back. The private store uses OPFS and falls back to a separate IndexedDB database in WebViews without OPFS. The editor handles UTF-8 text up to 1 MiB. Import stages a file, Save writes it, Download exports the draft, and Attach places a small draft in the composer. A conflicting edit is rejected when the earlier content no longer matches. A file changed by a separate program during a write can still race the check.

## Terminal

The command interpreter runs locally and works offline. It implements directory navigation, literal search, line filters, JSON formatting, file operations, redirection, quoted paths, pipelines and keyboard history. Try these commands in order.

```sh
mkdir demo
cd demo
echo "release checklist" > tasks.txt
echo "release notes" >> tasks.txt
cat tasks.txt | grep notes | sort > selected.txt
wc tasks.txt
sha256 selected.txt
cp tasks.txt copy.txt
ls
```

Type `help` for the full list. The interpreter has no OS process execution, package installation, environment variables, arbitrary network access or shell expansion. It cannot run Bash, PowerShell or programs installed on the host. File removal is non-recursive. The editor checks for changes before overwriting. Writes through the native file API are verified by reading back the result.

## Agent edits

Choose **+ → Agent commands** or turn on **Agent access** in the editor, close it and select **Agent**. Ask to read or create a file or run a browser terminal command. Agent mode supports up to four tool requests, then a final response. Disable access again when done.

The shield beside the mode selector controls workspace review. Each saved chat remembers its own choice on this device. New chats start with **Always ask**. Changing conversations revokes access to the previous workspace. The choice is fixed while a turn is running.

| Chat setting | Workspace behavior |
|---|---|
| Always ask | Review each requested file action. Review terminal commands and their output separately. |
| Ask for risky actions | Allow ordinary reads, directory navigation, listings and read-only pipelines. Review changes. |
| Full access | Also allow new files and directories within the granted writable workspace. |

Before granting access, review the model destinations. In either automatic mode, contents and command output can reach those models without another prompt. Keep private material out of the selected folder. Mygent asks for review of common sensitive paths, hidden files, deletion, moves, overwrites and appends. Filename checks cannot identify all secrets. Read-only attachments remain read-only. The choice never authorizes an OS shell, a new filesystem grant, an external tool or another device.

## Platform references

- [Origin private file system](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system)
- [StorageManager.getDirectory](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/getDirectory)
- [Window.showDirectoryPicker](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker)
- [FileSystemFileHandle.createWritable](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createWritable)
