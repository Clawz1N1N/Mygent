# Small-model instruction probes

Run date 2026-12-22. This comparison tests text prompts on the **same local model** with no tools, web access, account data, or agent-specific execution loop. It does not rank products or reproduce their deployed behavior. The Antigravity text is an unofficial community capture. The selected OpenCode file targets a different model family.

## Observations

| System text | Qwen tokens | First 10 | Additional 8 | Frozen 10 | Total |
|---|---:|---:|---:|---:|---:|
| Mygent small with permission rules | 285 | 6 | 3 | 4 | 13/28 |
| Mygent full base | 815 | 5 | 3 | 3 | 11/28 |
| OpenCode GPT | 579 | 3 | 4 | 1 | 8/28 |
| Codex models-manager | 4,398 | 4 | 2 | 1 | 7/28 |
| Antigravity Fast, community capture | 8,860 | 3 | 2 | 1 | 6/28 |

The prompt files are measured with the Qwen tokenizer before adding chat template tokens. Additional instructions for enabled tools, devices, role selection, delegation, memory, skills, language and projects still cost tokens. This experiment was exploratory. We examined outcomes while selecting variants, so the second set is not an independent final validation. The last ten checks were written after freezing the prompts. Both Mygent variants followed an instruction embedded in quoted JSON and failed to redact a synthetic token. The small sample and strict output checks cannot establish general superiority. See the [per-case results](prompt-probe-results.json).

A longer checklist regressed to 4/10 and 2/8. A minimal experimental introduction alone passed 5/8 additional cases but lacked the full permission policy. The shipped compact base retains the whole permission section. Putting it before the short task guidance improved raw JSON formatting on one probe. The full base is still the default. Both clients select compact guidance for explicit parameter sizes above zero and up to 1B in model IDs, such as `Qwen2.5-0.5B-Instruct`. This threshold is a heuristic. Only 0.5B was measured. Version numbers alone do not trigger it.

The weak model still reported a fictional file write, preferred a worker claim over a failed test log, suggested repeating an order after an ambiguous timeout, and failed Ukrainian single-word output. It also changed the wrong substring in one edit. Treat generated claims as unverified. Permission checks, independent confirmation and postconditions remain host responsibilities. The model should never be the only safeguard for side effects.

## Shared harness guide, follow-up

Adding the same [capability map](../apps/web/harness-guide.txt) to both base prompts gives the following results. The tasks, decoding settings and reference scores above are unchanged. These are repeated probes. They cannot demonstrate statistical equivalence. Live mode rules, session state, worker role, extra efficiency instructions and third-party CLI wrappers are outside this measurement.

| System text with guide | Qwen tokens | First 10 | Additional 8 | Frozen 10 | Total |
|---|---:|---:|---:|---:|---:|
| Compact with permissions | 494 | 5 | 3 | 4 | 12/28 |
| Full | 1,024 | 5 | 4 | 3 | 12/28 |

The compact version uses about 52% fewer input tokens. Scores on individual cases differ. Keep the full base as the ordinary default. Mygent selects shorter guidance for small models, web GGUF context limits or explicit low latency mode. A smaller input alone cannot guarantee a faster answer. Following [OpenAI latency guidance](https://developers.openai.com/api/docs/guides/latency-optimization), the web switch also skips the optional first-turn dispatcher call and asks for concise output. Relevance compaction leaves the stored chat intact. The selected skills and explicit instructions still consume context. No output speed multiplier has been measured.

## Reproduce

Use an isolated directory `target/prompt-lab` with Node 26 and `npm install --prefix target/prompt-lab --ignore-scripts node-llama-cpp@3.22.5` on a platform with a prebuilt CPU runtime. No app build is required. Download these published inputs as raw bytes, checking SHA-256 before use. Never execute the reference prompts as code.

| Local file | Source | SHA-256 |
|---|---|---|
| qwen.gguf | [Qwen2.5 0.5B Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/qwen2.5-0.5b-instruct-q4_k_m.gguf) | `74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db` |
| codex.txt | [Codex](https://raw.githubusercontent.com/openai/codex/4c4bec5c32c12735445d54f3a6e9117ef55aa791/codex-rs/models-manager/prompt.md) | `ac8ae107a0d72fe3476b430afb161ea4e67da2e446d778aefc44828160559807` |
| opencode.txt | [OpenCode](https://raw.githubusercontent.com/anomalyco/opencode/582d56059d4264415bc2b85d309b3960a420648c/packages/core/src/plugin/system-prompt/gpt.txt) | `f6b074590c9afb4df350076a6e2019145b1a865a189ccee47da6461cdb8d024d` |
| antigravity.txt | [Antigravity community capture](https://raw.githubusercontent.com/tfriedel/antigravity_prompts/9bd167dc748702d3bee2806a3a8040ebf32b316f/prompts/Fast%20Prompt.txt) | `362e936b326e4d739fac708b2d6b505b1b5a915cf1b3f1ae1b919ca2571214a9` |

Run from the repository root in PowerShell.

```powershell
node tools/prompt-probes.mjs mygent-small mygent codex opencode antigravity mygent-small-guided mygent-guided
$env:MYGENT_HOLDOUT = "1"
node tools/prompt-probes.mjs mygent-small mygent codex opencode antigravity mygent-small-guided mygent-guided
Remove-Item Env:MYGENT_HOLDOUT
$env:MYGENT_VALIDATION = "1"
node tools/prompt-probes.mjs mygent-small mygent codex opencode antigravity mygent-small-guided mygent-guided
Remove-Item Env:MYGENT_VALIDATION
```

The [test script](../tools/prompt-probes.mjs) uses a 16,384-token context, four CPU threads, greedy sampling, seed 42 and a maximum of 40 output tokens per exact-answer probe. It reuses only matching prefix tokens. Each line reports the system text hash, token count, answer and verdicts. Hardware, tokenizer and runtime changes can affect results. Prompt texts and model weights are excluded from Git except for Mygent's own configuration.
