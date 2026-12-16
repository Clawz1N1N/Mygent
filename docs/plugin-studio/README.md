# Plugin Studio

Choose **Plugin Studio** in the chat mode selector to ask a connected model to draft one plugin. A text-only model is enough. Include the trigger, expected input, result, one example and a condition under which the plugin should stop. The authoring instructions come from the bundled [creator skill](SKILL.md). Existing chat history, enabled instructions and selected model routing still apply.

Describe the intended behavior in your own terms. Specify any required environment or integration explicitly. Keep variable details as inputs so the plugin can be reused. Choose **Review plugin** under the reply.

**+ → Plugin Studio** also works without a provider. Start with a built-in example or load an exported JSON recipe. Edit the source, choose **Review package** and read the exact generated instructions or character map recipe. The preview reports the package size and SHA-256. Editing invalidates the preview. A malformed model response can be opened in the editor for repair.

## What can be installed

| Kind | Behavior | Export |
| --- | --- | --- |
| Skill | Reusable Markdown instructions. | SKILL.md with YAML front matter |
| Command | Template with optional arguments expanded by **Use once**. | Markdown, conventionally in a commands directory |
| Agent | Specialist role template with an explicit task and handoff. | Markdown, conventionally in an agents directory |
| Transform | A deterministic text operation compiled into the local Wasm ABI. | A standalone .wasm module |

**Save draft** stores up to sixteen editable drafts in this browser profile. They are unencrypted. **Export JSON** keeps the exact kind, source and examples in a portable recipe. This is the recommended format for editing elsewhere. Plain Markdown files imported as single skills can lose the distinction between a command and an agent template. On platforms without binary file export, move the recipe and generate the Wasm file on a compatible device.

**Install inactive** registers the artifact after confirmation. Replacing a module revokes prior prompt grants. Use **Plugins → Use once** for a single editable text prompt. For ongoing use, choose **Settings → General → Prompt extensions** and inspect the installed version again. An approved skill becomes a prompt contribution. An approved Wasm transform becomes a reviewed text tool for Agent mode. A command or role template cannot launch external processes.

**Ask the model to revise** prepares a draft containing the recipe and a requested change. Existing composer text is protected. Check the draft, destination and connected devices before sending. Saved Studio drafts stay local. Chat messages and installed plugins may be included in other explicitly approved workspace transfers.

## Transform compiler

The compiler derives a 256-entry lookup table from 1–16 sequential ASCII operations. It supports uppercasing, lowercasing, ROT13 and single printable character substitutions. It leaves UTF-8 multibyte sequences untouched. It checks 1–8 input/output examples against the map before preparing a module.

The instruction sequence is fixed. Only table data changes with the recipe. The module imports a capped 32-page memory from env.memory and exports transform(length). The input and output share page 31, with a 64 KiB runtime limit. The generated module has no start function, system calls, file permissions or network access. Studio uses the same isolated package inspection as the standard plugin installer.

Plugin Studio cannot turn arbitrary source code, native libraries, shell scripts or external hooks into trusted extensions. For unsupported automation, it can draft a bounded workflow for review. Inspect generated instructions and example outputs before enabling them.
