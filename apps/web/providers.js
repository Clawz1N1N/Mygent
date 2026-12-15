import {reserveBudget, settleBudget, resetTime} from './budgets-ledger.js';
import {estimate, readUsage, readLimits, usageRecord} from './usage.js';

/** Browser-only text providers. Never derive the destination of a saved key from a message. */
export const presets = Object.freeze([
  ['browser', 'Модель браузера', '', 'LanguageModel'],
  ['ollama', 'Ollama', 'http://127.0.0.1:11434/v1', 'llama3.2'],
  ['openai', 'OpenAI', 'https://api.openai.com/v1', 'gpt-4.1-mini'],
  ['google', 'Google Gemini', 'https://generativelanguage.googleapis.com/v1beta', 'gemini-2.5-flash'],
  ['anthropic', 'Anthropic Claude', 'https://api.anthropic.com/v1', 'claude-sonnet-4-6'],
  ['deepseek', 'DeepSeek', 'https://api.deepseek.com/v1', 'deepseek-v4-flash'],
  ['xai', 'xAI Grok', 'https://api.x.ai/v1', 'grok-4-1-fast-non-reasoning'],
  ['kimi', 'Moonshot Kimi', 'https://api.moonshot.ai/v1', 'kimi-k2.5'],
  ['mistral', 'Mistral', 'https://api.mistral.ai/v1', 'mistral-small-latest'],
  ['groq', 'Groq', 'https://api.groq.com/openai/v1', 'llama-3.3-70b-versatile'],
  ['github', 'GitHub Models', 'https://models.github.ai/inference', 'openai/gpt-4.1-mini'],
  ['openrouter', 'OpenRouter', 'https://openrouter.ai/api/v1', 'openai/gpt-4.1-mini'],
  ['custom', 'OpenAI-сумісний API', 'http://127.0.0.1:8080/v1', 'local-model'],
  ['codex', 'ChatGPT · Codex CLI', '', 'Підписка ChatGPT'],
  ['local-hf', 'Hugging Face · локально', '', ''],
].map(([id, label, baseUrl, model]) => Object.freeze({ id, label, baseUrl, model })));

class ProviderError extends Error {
  constructor(message, retryable = false, category = 'provider') {
    super(message);
    this.retryable = retryable;
    this.category = category;
  }
}

function httpError(status) {
  const temporary = [429, 500, 502, 503, 504, 529].includes(status);
  const detail = {
    401: 'Перевірте ключ API.',
    403: 'Постачальник заборонив доступ.',
    429: 'Досягнуто ліміту запитів або квоти.',
  }[status] || 'Перевірте модель, адресу й доступ до API.';
  return new ProviderError('HTTP ' + status + '. ' + detail, temporary, status === 429 ? 'rate-limit' : 'provider');
}

function endpoint(account, preset) {
  const raw = (account.baseUrl || preset.baseUrl).trim().replace(/\/+$/, '');
  if (preset.id !== 'custom' && raw !== preset.baseUrl) {
    throw new ProviderError('Для іншої адреси створіть окремий профіль сумісного API.');
  }
  let url;
  try { url = new URL(raw); } catch { throw new ProviderError('Некоректна адреса API.'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || /[?#\\]/.test(raw)) {
    throw new ProviderError('Вкажіть HTTPS або локальну адресу без ключів та параметрів.');
  }
  return url.href.replace(/\/+$/, '');
}

function requestFor(account, preset, messages) {
  const baseUrl = endpoint(account, preset);
  const model = account.model?.trim() || preset.model;
  const key = preset.id === 'ollama' ? '' : account.key?.trim();
  if (!key && !['custom', 'ollama'].includes(preset.id)) {
    throw new ProviderError('Додайте ключ API до профілю.');
  }
  const headers = { 'Content-Type': 'application/json' };
  const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
  const history = messages.filter(m => m.role !== 'system');
  if (preset.id === 'google') {
    if (!/^[a-zA-Z0-9._-]+$/.test(model)) throw new ProviderError('Некоректна назва моделі Gemini.');
    headers['x-goog-api-key'] = key;
    return {
      url: baseUrl + '/models/' + model + ':streamGenerateContent?alt=sse', headers,
      body: {
        systemInstruction: system ? { parts: [{ text: system }] } : undefined,
        contents: history.map(({ role, content }) => ({
          role: role === 'assistant' ? 'model' : role, parts: [{ text: content }],
        })),
      },
    };
  }
  if (preset.id === 'anthropic') {
    headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
    return {
      url: baseUrl + '/messages', headers,
      body: { model, system: system || undefined, messages: history, stream: true, max_tokens: 4096 },
    };
  }
  if (key) headers.Authorization = 'Bearer ' + key;
  const body = { model, messages, stream: true };
  if (['openai', 'deepseek', 'xai', 'groq', 'openrouter', 'ollama'].includes(preset.id)) {
    body.stream_options = { include_usage: true };
  }
  return { url: baseUrl + '/chat/completions', headers, body };
}

function parseEvent(data, emit, inspect) {
  if (data === '[DONE]') return true;
  const obj = JSON.parse(data);
  inspect(obj);
  if (obj.error) {
    const code = obj.error.code ?? obj.error.type;
    if ([429, '429', 'rate_limit_error', 'insufficient_quota', 'rate_limit_exceeded'].includes(code)) {
      throw httpError(429);
    }
    throw new ProviderError('Постачальник перервав відповідь.');
  }
  const choice = obj.choices?.[0];
  const candidate = obj.candidates?.[0];
  emit(choice?.delta?.content ?? choice?.message?.content);
  if (obj.delta?.type === 'text_delta') emit(obj.delta.text);
  if (Array.isArray(obj.content)) {
    for (const part of obj.content) if (part.type === 'text') emit(part.text);
  }
  for (const part of candidate?.content?.parts ?? []) if (!part.thought) emit(part.text);
  return Boolean(choice?.finish_reason || candidate?.finishReason || obj.type === 'message_stop');
}

async function readAnswer(response, emit, inspect) {
  if (!response.headers.get('content-type')?.includes('text/event-stream')) {
    parseEvent(await response.text(), emit, inspect);
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let finished = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const frames = pending.split(/\r?\n\r?\n/);
      pending = done ? '' : frames.pop();
      for (const frame of frames) {
        const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:'))
          .map(line => line.slice(5).trimStart()).join('\n');
        if (!data) continue;
        if (data === '[DONE]') return;
        finished = parseEvent(data, emit, inspect) || finished;
      }
      if (done) break;
    }
    if (!finished) throw new ProviderError('Потік обірвався до завершення відповіді.');
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function browserAnswer(messages, signal, emit) {
  const api = globalThis.LanguageModel;
  if (!api || await api.availability() !== 'available') {
    throw new ProviderError('Потрібна встановлена модель браузера з підтримкою Prompt API.', true);
  }
  const session = await api.create({ initialPrompts: messages.slice(0, -1), signal });
  try {
    const input = messages.at(-1).content;
    if (session.promptStreaming) {
      for await (const delta of session.promptStreaming(input, { signal })) emit(delta);
    } else {
      emit(await session.prompt(input, { signal }));
    }
  } finally {
    session.destroy();
  }
}

function limitOutput(provider, body, output) {
  if (output === undefined) return;
  if (provider === 'google') body.generationConfig = {...body.generationConfig, maxOutputTokens: output};
  else if (provider === 'openai') body.max_completion_tokens = output;
  else body.max_tokens = output;
}

async function attempt({account, history, image, input, signal, onStatus, onToken, onUsage, onLimits}) {
  const preset = presets.find(p => p.id === account.provider);
  if (!preset) throw new ProviderError('Невідомий постачальник.');
  const provider = preset.id, key = account.key?.trim();
  let model = account.model?.trim() || preset.model;
  let request, path;
  if (provider === 'codex') {
    if (globalThis.location?.hostname !== '127.0.0.1' || location.protocol !== 'http:')
      throw new ProviderError('Доступно через настільний Mygent у режимі codex.');
    if (account.cliProfile && !/^[a-zA-Z0-9_-]{1,40}$/.test(account.cliProfile))
      throw new ProviderError('Некоректний ID профілю CLI.');
    path = account.cliProfile ? '/bridge/codex/' + account.cliProfile : '/bridge/codex';
  } else if (!['browser', 'local-hf'].includes(provider)) {
    request = requestFor(account, preset, history);
  }
  if (image !== undefined) {
    if (!request) throw new ProviderError('This profile does not support images.');
    const {visionPayload} = await import('./vision.js');
    request.body = await visionPayload({provider, body: request.body, image});
  }
  signal?.throwIfAborted();
  const ticket = await reserveBudget({id: account.id, provider, model}, input).catch(() => {
    throw new ProviderError('Could not check IndexedDB limits. Request withheld.');
  });
  if (ticket.blocked) {
    const message = ticket.oversized ? 'This request exceeds the token limit even in a new window.'
      : ticket.blocked === 'budget' ? 'Local request or token limit reached.'
      : 'The provider requested a pause.';
    throw Object.assign(new ProviderError(message, true, ticket.blocked), ticket);
  }

  const started = performance.now(), stats = {};
  let text = '', complete = false, rejected = false, until = 0, category = 'rate-limit';
  const inspect = event => {
    readUsage(stats, event);
    const name = event.model ?? event.modelVersion ?? event.message?.model;
    if (typeof name === 'string' && /^[\w./:@+-]{1,180}$/.test(name) && !(key && name.includes(key))) model = name;
  };
  const emit = chunk => {
    signal?.throwIfAborted();
    if (typeof chunk !== 'string' || !chunk) return;
    text += chunk;
    onToken?.(chunk);
  };
  try {
    signal?.throwIfAborted();
    if (provider === 'codex') {
      const response = await fetch(path, {method:'POST', redirect:'error', credentials:'omit',
        headers:{'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},
        body:JSON.stringify(history), signal, cache:'no-store'});
      if (!response.ok) {
        rejected = true;
        if (response.status === 429) {
          until = resetTime(response.headers, readLimits(response.headers));
          throw httpError(429);
        }
        throw new ProviderError(response.status === 409 ? 'Попередній запит Codex ще триває.' : 'Запустіть mygent codex. Ліміт запиту 512 KiB.');
      }
      const body = await response.json();
      if (body.status) onLimits?.(account.id, {codex: body.status});
      if (body.status?.ordinaryUsageAllowed === false && (!body.error || body.exhausted === true)) {
        for (const w of [body.status.primary, body.status.secondary]) {
          if (w?.usedPercent >= 100 && Number.isSafeInteger(w.resetsAt) && w.resetsAt < 8640000000000) {
            until = Math.max(until, w.resetsAt * 1000);
          }
        }
      }
      if (body.error) {
        rejected = body.exhausted === true && (!body.status || body.status.ordinaryUsageAllowed === false);
        throw new ProviderError(body.error, rejected, 'rate-limit');
      }
      inspect(body);
      emit(body.result);
    } else if (provider === 'local-hf') {
      try {
        const {localGenerate} = await import('./engine.js');
        signal?.throwIfAborted();
        const answer = await localGenerate({model, messages: history, maxTokens: ticket.output, signal, onToken:emit, onStatus,
          onUsage: usage => readUsage(stats, {usage})});
        if (!text) emit(answer);
      } catch {
        signal?.throwIfAborted();
        throw new ProviderError('Локальна модель недоступна. Перевірте її в каталозі та наявність вільної пам’яті.', true);
      }
    } else if (provider === 'browser') {
      await browserAnswer(history, signal, emit);
    } else {
      const {url, headers, body} = request;
      limitOutput(provider, body, ticket.output);
      const response = await fetch(url, {
        method: 'POST', headers, body: JSON.stringify(body), signal,
        redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
      });
      const api = readLimits(response.headers);
      onLimits?.(account.id, {api});
      if (!response.ok) {
        rejected = true;
        await response.body?.cancel().catch(() => {});
        const error = httpError(response.status);
        category = error.category;
        if (error.retryable) until = resetTime(response.headers, api);
        throw error;
      }
      until = resetTime(response.headers, api);
      await readAnswer(response, emit, inspect);
    }
    signal?.throwIfAborted();
    if (!text.trim()) throw new ProviderError('Модель не повернула тексту.');
    complete = true;
    return {text, accountId: account.id};
  } catch (error) {
    signal?.throwIfAborted();
    if (!(error instanceof ProviderError)) {
      throw new ProviderError(provider === 'browser'
        ? 'Локальна модель недоступна. Перевірте підтримку мови та розмір контексту.'
        : 'Запит не завершено. Перевірте з’єднання, CORS і формат відповіді.');
    }
    if (text || Object.keys(stats).length) error.retryable = false;
    if ((error.retryable && error.category === 'rate-limit') || provider === 'browser' || provider === 'local-hf') {
      rejected = true;
    }
    throw Object.assign(error, {until, waitMs: ticket.waitMs});
  } finally {
    let tokens = rejected ? 0 : undefined;
    let record;
    if (text || Object.keys(stats).length) {
      record = usageRecord(account, account.modelLabel || model, stats, history, text,
        Math.round(performance.now() - started), complete);
      if (image !== undefined && record.estimated.includes('input')) record.input += 2048;
      tokens = stats.total ?? (record.input + record.output);
    }
    try {
      await settleBudget(ticket, tokens, until, category);
    } catch {
      // Never reissue a completed or ambiguous POST because local storage failed.
      onStatus?.('Usage update failed. The original reservation remains in place.');
    }
    if (record) onUsage?.(record);
  }
}

function waitForReset(ms, signal) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal?.addEventListener('abort', cancel, {once: true});
  });
}

/** The caller selects accounts[0]. Only explicit, independent reserves can receive the same text. */
export async function generate({accounts, messages, image, signal, onStatus, onToken, onUsage, onLimits, onRecovery}) {
  if (!accounts?.length || accounts[0].enabled === false) {
    throw new ProviderError('Оберіть активний основний профіль.');
  }
  if (!Array.isArray(messages) || messages.at(-1)?.role !== 'user' ||
      messages.some(m => !['system', 'assistant', 'user'].includes(m?.role) || typeof m.content !== 'string')) {
    throw new ProviderError('Очікується текстова історія із запитом користувача наприкінці.');
  }
  const history = messages.map(({role, content}) => ({role, content}));
  const input = history.reduce((n, m) => n + estimate(m.content), image === undefined ? 0 : 2048);
  const usedIds = new Set(), usedKeys = new Set();
  const route = accounts.filter((account, index) => {
    const key = account.key?.trim();
    if (account.enabled === false || (index && account.fallback !== true)
      || usedIds.has(account.id) || (key && usedKeys.has(key))) return false;
    usedIds.add(account.id);
    if (key) usedKeys.add(key);
    return true;
  });

  let waited = false;
  for (let index = 0; index < route.length;) {
    signal?.throwIfAborted();
    const account = route[index];
    const label = presets.find(p => p.id === account.provider)?.label;
    onStatus?.((index ? 'Резерв · ' : 'Запит · ') + label);
    try {
      return await attempt({account, history, image, input, signal, onStatus, onToken, onUsage, onLimits});
    } catch (error) {
      signal?.throwIfAborted();
      if (!(error instanceof ProviderError) || !error.retryable) throw error;
      onStatus?.(label + ' · ' + error.message);
      const waitMs = Math.max(0, (error.until || 0) - Date.now());
      const canWait = !waited && !!error.until && error.waitMs > 0 && waitMs <= error.waitMs;
      const canSwitch = index + 1 < route.length;
      const choice = await onRecovery?.({category: error.category, waitMs, canWait, canSwitch, signal});
      signal?.throwIfAborted();
      if (choice === 'stop') throw error;
      if (canWait && !(choice === 'switch' && canSwitch)) {
        waited = true;
        const remaining = Math.min(waitMs, Math.max(0, error.until - Date.now()));
        onStatus?.(label + ' · Paused until ' + new Date(error.until).toLocaleTimeString('en-US')
          + ' · The request will resume automatically.');
        await waitForReset(remaining, signal);
      } else if (canSwitch) {
        index++;
      } else {
        throw error;
      }
    }
  }
}
