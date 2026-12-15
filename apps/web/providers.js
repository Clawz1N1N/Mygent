import {readUsage, readLimits, usageRecord} from './usage.js';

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
  constructor(message, retryable = false) {
    super(message);
    this.retryable = retryable;
  }
}

const cooldowns = new Map();
function httpError(status, accountId, retryAfter) {
  const temporary = [429, 500, 502, 503, 504, 529].includes(status);
  if (temporary && retryAfter) {
    const until = /^\d+$/.test(retryAfter) ? Date.now() + Number(retryAfter) * 1000 : Date.parse(retryAfter);
    if (Number.isFinite(until) && until > Date.now()) cooldowns.set(accountId, until);
  }
  const detail = {
    401: 'Перевірте ключ API.',
    403: 'Постачальник заборонив доступ.',
    429: 'Досягнуто ліміту запитів або квоти.',
  }[status] || 'Перевірте модель, адресу й доступ до API.';
  return new ProviderError('HTTP ' + status + '. ' + detail, temporary);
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
    if ([429, 'rate_limit_error', 'insufficient_quota', 'rate_limit_exceeded'].includes(code)) {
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
    throw new ProviderError('Потрібна встановлена модель браузера з підтримкою Prompt API.');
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

/** The caller selects accounts[0]. Only explicit, independent reserves can receive the same text. */
export async function generate({ accounts, messages, signal, onStatus, onToken, onUsage, onLimits }) {
  if (!accounts?.length || accounts[0].enabled === false) {
    throw new ProviderError('Оберіть активний основний профіль.');
  }
  if (!Array.isArray(messages) || messages.at(-1)?.role !== 'user' ||
      messages.some(m => !['system', 'assistant', 'user'].includes(m?.role) || typeof m.content !== 'string')) {
    throw new ProviderError('Очікується текстова історія із запитом користувача наприкінці.');
  }
  const history = messages.map(({ role, content }) => ({ role, content }));
  const usedIds = new Set();
  const usedKeys = new Set();
  let lastError;
  for (const [index, account] of accounts.entries()) {
    signal?.throwIfAborted();
    if (account.enabled === false || (index && account.fallback !== true) || usedIds.has(account.id)) continue;
    const key = account.key?.trim();
    if (key && usedKeys.has(key)) continue;
    usedIds.add(account.id);
    if (key) usedKeys.add(key);
    const preset = presets.find(p => p.id === account.provider);
    if (!preset) throw new ProviderError('Невідомий постачальник.');
    let text = '';
    const started = performance.now(), stats = {};
    let model = account.model || preset.model, complete = false;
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
      if (cooldowns.get(account.id) > Date.now()) {
        throw new ProviderError('Триває перерва за вказівкою постачальника.', true);
      }
      cooldowns.delete(account.id);
      onStatus?.((index ? 'Резерв · ' : 'Запит · ') + preset.label);
      if (preset.id === 'codex') {
        if (globalThis.location?.hostname!=='127.0.0.1'||location.protocol!=='http:')
          throw new ProviderError('Доступно через настільний Mygent у режимі codex.')
        if(account.cliProfile&&!/^[a-zA-Z0-9_-]{1,40}$/.test(account.cliProfile))throw new ProviderError('Некоректний ID профілю CLI.')
        const path=account.cliProfile?'/bridge/codex/'+account.cliProfile:'/bridge/codex'
        const response=await fetch(path,{method:'POST',redirect:'error',credentials:'omit',
          headers:{'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},
          body:JSON.stringify(history),signal,cache:'no-store'})
        if(!response.ok)throw new ProviderError(response.status===409?'Попередній запит Codex ще триває.':'Запустіть mygent codex. Ліміт запиту 512 KiB.')
        const body=await response.json()
        if(body.error)throw new ProviderError(body.error,body.exhausted===true)
        inspect(body)
        if (body.status) onLimits?.(account.id, {codex:body.status});
        emit(body.result)
      } else if (preset.id === 'local-hf') {
        try {
          const {localGenerate} = await import('./engine.js');
          signal?.throwIfAborted();
          const answer = await localGenerate({model, messages: history, signal, onToken:emit, onStatus,
            onUsage: usage => readUsage(stats, {usage})});
          if (!text) emit(answer);
        } catch {
          signal?.throwIfAborted();
          throw new ProviderError('Локальна модель недоступна. Перевірте її в каталозі та наявність вільної пам’яті.');
        }
      } else if (preset.id === 'browser') {
        await browserAnswer(history, signal, emit);
      } else {
        const { url, headers, body } = requestFor(account, preset, history);
        const response = await fetch(url, {
          method: 'POST', headers, body: JSON.stringify(body), signal,
          redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
        });
        onLimits?.(account.id, {api:readLimits(response.headers)});
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          throw httpError(response.status, account.id, response.headers.get('retry-after'));
        }
        await readAnswer(response, emit, inspect);
      }
      signal?.throwIfAborted();
      if (!text.trim()) throw new ProviderError('Модель не повернула тексту.');
      complete = true;
      return { text, accountId: account.id };
    } catch (error) {
      signal?.throwIfAborted();
      if (!(error instanceof ProviderError)) {
        throw new ProviderError(preset.id === 'browser'
          ? 'Локальна модель недоступна. Перевірте підтримку мови та розмір контексту.'
          : 'Запит не завершено. Перевірте з’єднання, CORS і формат відповіді.');
      }
      if (!error.retryable || text) throw error;
      lastError = error;
      onStatus?.(preset.label + ' · ' + error.message);
    } finally {
      if (text || Object.keys(stats).length) {
        onUsage?.(usageRecord(account, account.modelLabel || model, stats, history, text, Math.round(performance.now() - started), complete));
      }
    }
  }
  throw lastError;
}
