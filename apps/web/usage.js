// Keep only counters. Streaming APIs send cumulative snapshots, sometimes split
// across events (Claude's message_start and message_delta).
const count = n => Number.isSafeInteger(n) && n >= 0;
export function readUsage(stats, event) {
  const u = event.usageMetadata ?? event.usage ?? event.message?.usage ?? event.x_groq?.usage;
  if (!u) return;
  const counters = {
    input: u.prompt_tokens ?? u.input_tokens ?? u.promptTokenCount,
    output: u.completion_tokens ?? u.output_tokens ?? u.candidatesTokenCount,
    cached: u.prompt_tokens_details?.cached_tokens ?? u.input_tokens_details?.cached_tokens ??
      u.prompt_cache_hit_tokens ?? u.cache_read_input_tokens ?? u.cachedContentTokenCount,
    written: u.cache_creation_input_tokens,
    reasoning: u.completion_tokens_details?.reasoning_tokens ?? u.output_tokens_details?.reasoning_tokens ??
      u.thoughtsTokenCount,
    total: u.total_tokens ?? u.totalTokenCount,
  };
  for (const [key, value] of Object.entries(counters)) if (count(value)) stats[key] = value;
}

// Deliberately coarse and language dependent. Do not guess a cache-hit rate.
export const estimate = text => Math.ceil(text.length / 3);

export function usageRecord(account, model, stats, messages, text, elapsed, complete) {
  let {input, output, cached, written, reasoning, total} = stats;
  if (account.provider === 'anthropic' && count(input)) {
    // Claude reports reads and writes outside the base input count.
    input += (cached ?? 0) + (written ?? 0);
  }
  if (account.provider === 'google' && count(output)) output += reasoning ?? 0;
  if (!count(output) && count(input) && count(total) && total >= input) output = total - input;
  if (!count(input) && count(output) && count(total) && total >= output) input = total - output;
  const estimated = [];
  if (!count(input)) {
    estimated.push('input');
    input = messages.reduce((n, m) => n + estimate(m.content), 0);
  }
  if (!count(output)) {
    estimated.push('output');
    output = estimate(text);
  }
  return {
    accountId: account.id, provider: account.provider, model, elapsed, complete,
    input, output, cached, written, reasoning, estimated,
    ...(messages[0]?.role==='system'?{systemChars:[...messages[0].content].length,systemEstimate:estimate(messages[0].content)}:{}),
  };
}

export function totals(records) {
  const result = {input: 0, output: 0, cached: 0, unknownCache: 0, estimated: {input: 0, output: 0}};
  for (const r of records) {
    for (const field of ['input', 'output']) {
      if (r.estimated.includes(field)) result.estimated[field] += r[field];
      else result[field] += r[field];
    }
    if (count(r.cached)) result.cached += r.cached;
    else result.unknownCache++;
  }
  return result;
}

// API rate limits concern requests or tokens, distinct from subscription usage.
// Read just the documented headers visible to the browser under CORS.
export function readLimits(headers) {
  const limits = [];
  for (const field of ['requests', 'tokens', 'input-tokens', 'output-tokens']) {
    for (const prefix of ['x-ratelimit', 'anthropic-ratelimit']) {
      const get = kind => headers.get(prefix === 'x-ratelimit' ?
        prefix + '-' + kind + '-' + field : prefix + '-' + field + '-' + kind);
      const remaining = get('remaining'), limit = get('limit'), reset = get('reset');
      if (!/^\d{1,15}$/.test(remaining) || !/^\d{1,15}$/.test(limit)) continue;
      limits.push({field, remaining: Number(remaining), limit: Number(limit),
        reset: /^[0-9.ZT:+hmsd-]{1,40}$/.test(reset) ? reset : undefined});
      break;
    }
  }
  return limits;
}
