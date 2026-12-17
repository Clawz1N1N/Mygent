# Request and token limits

Open **Limits** in the provider strip at the bottom of the chat.

1. Choose all requests, a provider, a model at that provider, or a single account. Two profiles using the same model ID at the same provider share a model limit.
2. Choose a window of 1 or 10 seconds, 1 or 5 minutes, 1 or 5 hours, a day, a week or 30 days. Each window starts on its first request. For example, you can allow 10 requests per minute for one model and 100,000 tokens per day for its provider.
3. Enter the request limit, token limit, or both. A blank field or zero removes that limit. To remove a rule, click its row, clear both fields, and save.
4. Choose a recovery policy and click **Save**. By default Mygent waits up to one minute. You can choose a threshold from one to five minutes or switch immediately to an approved fallback. Choose fallback accounts and their order in model settings.

## When a limit is reached

Before each attempt through the provider adapter, including agent and team steps, Mygent checks all applicable rules in one IndexedDB transaction. If several limits block the request, the latest reset time applies. An input too large to fit in a fresh window goes straight to fallback selection.

If the reset is close enough, Mygent shows the resume time and retries once per model call. When every approved option is temporarily blocked and a usable reset time is known, the chat can wait beyond the short threshold for the earliest eligible route. The strip counts down. The stop button cancels the wait. Keep the tab open. Background tabs may delay timers. Reloading preserves counters but ends the task.

For HTTP 429 and temporary API errors, Mygent checks `Retry-After`, `retry-after-ms`, and reset headers on exhausted API counters. These must be visible to the browser under CORS. For Codex CLI, Mygent uses the exhausted primary and secondary windows after a confirmed quota rejection before the prompt is sent. An unknown subscription status stops the request.

If the wait is too long or unknown, Mygent checks the next enabled fallback. A different, explicitly approved model at the same provider and base URL can use the same API key. Both models still share any provider limit. If no fallback is available, the task stops. The optional local dispatcher receives only the failure category, wait duration, and available actions. It can choose to wait, switch or stop. There is no automatic replay after partial output, an ambiguous network failure, or an authentication denial.

## Accounting

- One request means one attempted call, including an explicit provider rejection. A request blocked by a local limit before sending consumes no allowance.
- The token budget includes the full input history and output. The initial estimate rounds up one token per three UTF-16 code units per message, plus estimates for [media attachments](media-input.md). With an active token limit, Mygent reserves space for the configured output maximum or 4,096 tokens by default, subject to the remaining allowance. It passes that cap to the API or local GGUF engine. The engine can apply a lower limit.
- After a response, the reservation is replaced by the provider counters or estimates for missing data. An explicit rejection without output releases the token reservation. An ambiguous network failure or closed tab can retain the reservation until the end of the window.
- Actual usage can exceed the estimate. Tokenization varies by model. Codex CLI and the browser's built-in model do not accept a hard output cap here. For financial safeguards, also set spending limits with your provider.
- The `mygent.budgets` database stores rules, identifiers, counters and reset times. It contains no messages, images or API keys. Tabs sharing a browser profile, protocol, host and port use the same limits. Clearing site data removes them. If IndexedDB is unavailable, the browser stops before sending.
