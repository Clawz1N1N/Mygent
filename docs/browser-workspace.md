# Browser workspace

Use the terminal icon inside the composer. A private directory belongs to the current project or the personal workspace outside projects. Changes persist in the browser profile. Export important files separately before deleting a project or clearing site data. Devices and even different ports on the same computer have different origins.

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

Turn on **Agent access with review** for the open project, close the editor and select **Agent** in the composer. Ask to read or create a file. The model can request a listing, read or complete replacement. Review the path before sending any contents. For a replacement, compare the existing and proposed text before applying it. The model gets a result only after the host processes the operation. Models cannot run terminal commands through this interface. Agent mode supports up to four tool requests, then a final response. Disable access again when done.

## Platform references

- [Origin private file system](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system)
- [StorageManager.getDirectory](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/getDirectory)
- [Window.showDirectoryPicker](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker)
- [FileSystemFileHandle.createWritable](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createWritable)
