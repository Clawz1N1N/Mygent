# Images, audio and video in chat

Choose a model, switch to **Chat**, and use **Add files**. Enter a message and review the filenames and possible recipients before confirming. **Auto** uses the chat path for a turn with media. Media is unavailable for team plans, agent steps, local commands and screen control. Screen capture has a separate consent flow.

Mygent reads native inputs from the model list when the API reports them. To check or change the selection, open the account in **Settings → Models → Model capabilities**. An unconfirmed or unchecked input type blocks that attachment. Mark a format only if the model and endpoint actually support it. An API may list models that cannot process chat requests.

## Supported inputs

| File type | Accepted formats | Provider adapters |
| --- | --- | --- |
| Image | JPEG, PNG, WebP | Gemini, Anthropic, OpenAI, OpenRouter, custom OpenAI-compatible endpoints, Ollama, GitHub Models, Mistral, xAI, Kimi, Groq |
| Audio | MP3, WAV | Gemini, OpenAI, OpenRouter, custom OpenAI-compatible endpoints |
| Video | MP4, WebM | Gemini, OpenRouter, custom OpenAI-compatible endpoints |

Each profile must support **all** attached formats. The adapters use native Gemini inline data, Anthropic image blocks, or OpenAI-compatible image, audio and video parts. No separate hosting service is used. Mygent does not upload to public URLs, extract key frames, transcribe audio or substitute a text-only request if the format is unsupported.

The composer allows up to six files, including text. An individual image can be up to 4 MiB. All media combined can be up to 8 MiB before base64 encoding, which adds roughly a third to the request size. A provider can impose tighter codec, duration, file count, context or payload limits. Mygent checks file signatures and lengths but does not decode the complete file to validate it.

## Privacy and retries

- Selection reads the files into browser memory. Cancelling confirmation keeps them selected. Remove a file by clicking its name.
- Confirmation covers the current turn and any approved retries or backups for that turn. A backup that lacks support for any attached format is skipped. Without a compatible route the request stops.
- The provider receives the original file bytes, including embedded metadata such as location tags. Remove sensitive metadata before attaching a file. Check the provider's retention policy.
- Mygent sends the media only on the final user message. It does not append the media bytes or filenames to stored chat text, budget records or later requests. The attachment count, text attachments and the assistant's reply can remain in history. A response may describe or quote sensitive content.
- The [local token budget](budgets.md) initially reserves 2,048 tokens per image. Audio and video use rough estimates of one token per 512 and 128 bytes respectively, rounded up with a minimum of 256 per file. Compressed size is a poor indicator of duration or provider billing. Reported input usage supersedes these estimates.
