import {reserveBudget, settleBudget, resetTime} from './budgets-ledger.js';
import {quotaPlan,observedRates,withPressure} from './quota-pressure.js';
import {forgetBalance} from './balance.js';
export {setQuotaReader} from './quota-pressure.js';
import {canSubscribe,subscriptionFetch} from './subscription-link.js';
import {attachMedia, supportsMedia, validateMedia} from './media-input.js';
import {estimate, readUsage, readLimits, usageRecord} from './usage.js';

/** Browser-only text providers. Never derive the destination of a saved key from a message. */
export const presets = Object.freeze([
  ['browser', 'Browser AI', '', 'LanguageModel'],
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
  ['huggingface', 'Hugging Face · Inference Providers', 'https://router.huggingface.co/v1', ''],
  ['openrouter', 'OpenRouter', 'https://openrouter.ai/api/v1', 'openai/gpt-4.1-mini'],
  ['custom', 'OpenAI-compatible API', 'http://127.0.0.1:8080/v1', 'local-model'],
  ['codex', 'ChatGPT', '', 'ChatGPT subscription'],
  ['copilot', 'GitHub Copilot', '', 'Copilot subscription'],
  ['antigravity', 'Google Antigravity', '', 'Antigravity CLI'],
  ['local-hf', 'Hugging Face · local', '', ''],
].map(([id, label, baseUrl, model]) => Object.freeze({ id, label, baseUrl, model })));

export const isSubscription = provider => ['codex','antigravity','copilot'].includes(provider);

// A local CLI can process one operation at a time. If the user sends while
// the startup check is running, wait before reserving or submitting a turn.
const checking=new Map();
const profileKey=(provider,profile)=>provider+'/'+(profile||'');
export function readSubscription(provider,profile) {
  if(!isSubscription(provider)||(profile&&!/^[a-zA-Z0-9_-]{1,40}$/.test(profile)))throw Error();
  const url=(provider==='copilot'?'/bridge/copilot-status':provider==='antigravity'?'/bridge/agy-status':'/bridge/status')+(profile?'/'+profile:'');
  const key=profileKey(provider,profile);
  if(!checking.has(key)) {
    const check=subscriptionFetch(url,{
      method:'POST',headers:{'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},
      body:'{}',redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(32000),
    }).then(async response=>({
      busy:response.status===409,
      status:response.ok&&(await response.json()).result,
    })).finally(()=>checking.delete(key));
    checking.set(key,check);
  }
  return checking.get(key);
}

class ProviderError extends Error {
  constructor(message, retryable = false, category = 'provider') {
    super(message);
    this.retryable = retryable;
    this.category = category;
  }
}

function httpError(status) {
  if(status===402)return new ProviderError('Payment required or insufficient credits.',true,'payment');
  const temporary = [429, 500, 502, 503, 504, 529].includes(status);
  const detail = {
    401: 'Check your API key.',
    403: 'The provider denied access.',
    429: 'Rate limit or quota reached.',
  }[status] || 'Check the model, endpoint and API access.';
  return Object.assign(new ProviderError('HTTP ' + status + '. ' + detail, temporary, status === 429 ? 'rate-limit' : 'provider'),{status});
}

const depleted=code=>['insufficient_quota','insufficient_balance','insufficient_credits','billing_hard_limit_reached','credit_balance_exhausted'].includes(code);
async function billingRejection(response){
  const size=Number(response.headers.get('content-length'));
  if(![400,403,429].includes(response.status)||!response.headers.get('content-type')?.includes('application/json')||size>16384)return false;
  const reader=response.body?.getReader();
  if(!reader)return false;
  const timer=setTimeout(()=>reader.cancel().catch(()=>{}),2000);
  try{
    const decoder=new TextDecoder();
    let length=0,text='';
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      if((length+=value.length)>16384)return false;
      text+=decoder.decode(value,{stream:true});
    }
    const {error}=JSON.parse(text+decoder.decode());
    return depleted(error?.code)||depleted(error?.type);
  }catch{return false}
  finally{clearTimeout(timer);reader.cancel().catch(()=>{});reader.releaseLock()}
}

export function endpoint(account, preset) {
  const raw = (account.baseUrl || preset.baseUrl).trim().replace(/\/+$/, '');
  if (preset.id !== 'custom' && raw !== preset.baseUrl) {
    throw new ProviderError('Choose a compatible API profile to use another endpoint.');
  }
  let url;
  try { url = new URL(raw); } catch { throw new ProviderError('Invalid API endpoint.'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || /[?#\\]/.test(raw)) {
    throw new ProviderError('Use HTTPS or a local address without credentials or query parameters.');
  }
  return url.href.replace(/\/+$/, '');
}

function requestFor(account, preset, messages) {
  const baseUrl = endpoint(account, preset);
  const model = account.model?.trim() || preset.model;
  const key = preset.id === 'ollama' ? '' : account.key?.trim();
  if (!key && !['custom', 'ollama'].includes(preset.id)) {
    throw new ProviderError('Enter the API key for this profile.');
  }
  const headers = { 'Content-Type': 'application/json' };
  const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
  const history = messages.filter(m => m.role !== 'system');
  if (preset.id === 'google') {
    if (!/^[a-zA-Z0-9._-]+$/.test(model)) throw new ProviderError('Invalid Gemini model ID.');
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
  if (['openai', 'deepseek', 'xai', 'groq', 'openrouter', 'huggingface', 'ollama'].includes(preset.id)) {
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
    if(depleted(code)||code===402||code==='402')throw httpError(402);
    if ([429, '429', 'rate_limit_error', 'insufficient_quota', 'rate_limit_exceeded'].includes(code)) {
      throw httpError(429);
    }
    throw new ProviderError('The provider interrupted the response.');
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
    if (!finished) throw new ProviderError('The stream ended before the response was complete.');
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function browserAnswer(messages, signal, emit) {
  const api = globalThis.LanguageModel;
  if (!api || await api.availability() !== 'available') {
    throw new ProviderError('Install a browser model with Prompt API support.', true);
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

const levels = ['auto','off','minimal','low','medium','high','xhigh','max'];
export function reasoningOptions(account) {
  if (!account.reasoningLevels?.length) return levels;
  return levels.filter(level => level === 'auto' ? !account.variants : account.reasoningLevels.includes(level));
}

function configureRequest(account, body, output) {
  const {provider, reasoning} = account;
  if (reasoning !== 'auto' && reasoningOptions(account).includes(reasoning === 'none' ? 'off' : reasoning)) {
    const off = reasoning === 'none' || reasoning === 'off';
    if (provider === 'google') {
      const thinkingConfig = off ? {thinkingBudget: 0} : {thinkingLevel: reasoning.toUpperCase()};
      body.generationConfig = {...body.generationConfig, thinkingConfig};
    } else if (provider === 'anthropic') {
      body.thinking = {type: off ? 'disabled' : 'adaptive'};
      if (!off) body.output_config = {effort: reasoning};
    } else if (provider === 'openrouter') {
      body.reasoning = {effort: off ? 'none' : reasoning};
    } else {
      body.reasoning_effort = off ? 'none' : reasoning;
    }
  }
  if (output === undefined) return;
  if (provider === 'google') body.generationConfig = {...body.generationConfig, maxOutputTokens: output};
  else if (provider === 'openai') body.max_completion_tokens = output;
  else body.max_tokens = output;
}

async function attempt({account, worker, history, image, media, extraInput, input, signal, onStatus, onToken, onUsage, onLimits}) {
  const preset = presets.find(p => p.id === account.provider);
  if (!preset) throw new ProviderError('Unknown provider.');
  const provider = preset.id, key = account.key?.trim();
  if (Number.isSafeInteger(account.maxInput) && account.maxInput > 0 && input > account.maxInput) {
    throw new ProviderError('Estimated input exceeds the model input limit.', true, 'budget');
  }
  if (image !== undefined && account.modalities?.length && !account.modalities.includes('image')) {
    throw new ProviderError('This model is configured without image input.');
  }
  const maxOutput = Number.isSafeInteger(account.maxOutput) && account.maxOutput > 0 ? account.maxOutput : undefined;
  let model = account.model?.trim() || preset.model;
  let request, path;
  if (isSubscription(provider)) {
    if (!canSubscribe(provider,account.cliProfile))
      throw new ProviderError('Use the Mygent subscription host on this computer.');
    if (account.cliProfile && !/^[a-zA-Z0-9_-]{1,40}$/.test(account.cliProfile))
      throw new ProviderError('Invalid CLI profile ID.');
    path = (provider==='copilot'?'/bridge/copilot-chat':provider === 'antigravity' ? '/bridge/agy-chat':'/bridge/codex') +
      (account.cliProfile ? '/'+account.cliProfile : '');
    const check=checking.get(profileKey(provider,account.cliProfile));
    if(check)await check.catch(()=>{});
  } else if (!['browser', 'local-hf'].includes(provider)) {
    request = requestFor(account, preset, history);
  }
  if (image !== undefined) {
    if (!request) throw new ProviderError('This profile does not support images.');
    const {visionPayload} = await import('./vision.js');
    request.body = await visionPayload({provider, body: request.body, image});
  }
  if (media.length) {
    if (!request || !supportsMedia(media, account)) throw new ProviderError('This profile cannot receive the attached media.');
    request.body = attachMedia(provider, request.body, media);
  }
  signal?.throwIfAborted();
  const ticket = await reserveBudget({id: account.id, provider, model}, input, maxOutput).catch(() => {
    throw new ProviderError('Could not check IndexedDB limits. Request withheld.');
  });
  if(typeof window!=='undefined')window.dispatchEvent(new Event('mygent:limits'))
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
    // Only announce a route that passed preflight and budget checks.
    // Resolve the display name locally, never expose account credentials.
    if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('mygent:model-in-use',{detail:{id:account.id,worker}}));
    if (isSubscription(provider)) {
      // Budgets and history use the stable model family. Only the CLI
      // receives the exact catalog token for the selected effort.
      const requested=provider==='antigravity'&&account.variants?account.variants[account.reasoning]:model;
      const customModel=model&&model!==preset.model;
      if(customModel&&(typeof requested!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,119}$/.test(requested)))
        throw new ProviderError('Refresh this subscription’s model list and choose a supported reasoning level.');
      const effort=provider==='codex'&&customModel&&account.reasoning!=='auto'&&
        account.reasoningLevels?.includes(account.reasoning)?(account.reasoning==='off'?'none':account.reasoning):undefined;
      const response = await subscriptionFetch(path, {method:'POST', redirect:'error', credentials:'omit',
        headers:{'Content-Type':'application/json','X-Mygent-Client':'desktop-v1',...(customModel?{'X-Mygent-Model':requested}:{}),
          ...(effort?{'X-Mygent-Effort':effort}:{})},
        body:JSON.stringify(history), signal, cache:'no-store'});
      if (!response.ok) {
        rejected = true;
        if (response.status === 429) {
          until = resetTime(response.headers, readLimits(response.headers), Date.now(), true);
          throw httpError(429);
        }
        throw new ProviderError(response.status === 409 ? 'The CLI is busy. Try again shortly.' :
          provider !== 'codex' ? 'Start node tools/subscriptions.mjs and open port 17349. Request limit is 512 KiB.' :
          'Start mygent codex. Request limit is 512 KiB.');
      }
      const body = await response.json();
      if (provider !== 'codex') onLimits?.(account.id, {refresh:true});
      else if (body.status) onLimits?.(account.id, {codex: body.status});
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
        throw new ProviderError('Local model unavailable. Check the catalog and available memory.', true);
      }
    } else if (provider === 'browser') {
      await browserAnswer(history, signal, emit);
    } else {
      const {url, headers, body} = request;
      configureRequest(account, body, ticket.output);
      const response = await fetch(url, {
        method: 'POST', headers, body: JSON.stringify(body), signal,
        redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
      });
      const api = readLimits(response.headers);
      observedRates(signal,account.id,api);
      onLimits?.(account.id, {api, httpStatus:response.status});
      if (!response.ok) {
        rejected = true;
        if(await billingRejection(response))throw httpError(402);
        await response.body?.cancel().catch(() => {});
        const error = httpError(response.status);
        category = error.category;
        if (error.retryable) until = resetTime(response.headers, api, Date.now(), response.status === 429);
        throw error;
      }
      until = resetTime(response.headers, api);
      await readAnswer(response, emit, inspect);
    }
    signal?.throwIfAborted();
    if (!text.trim()) throw new ProviderError('The model returned no text.');
    complete = true;
    return {text, accountId: account.id};
  } catch (error) {
    signal?.throwIfAborted();
    if (!(error instanceof ProviderError)) {
      throw new ProviderError(provider === 'browser'
        ? 'Local model unavailable. Check language support and context size.'
        : 'Request failed. Check the connection, CORS and response format.');
    }
    if (text || Object.keys(stats).length) error.retryable = false;
    if ((error.retryable && ['rate-limit','payment'].includes(error.category)) || provider === 'browser' || provider === 'local-hf') {
      rejected = true;
    }
    throw Object.assign(error, {until, waitMs: ticket.waitMs});
  } finally {
    let tokens = rejected ? 0 : undefined;
    let record;
    if (text || Object.keys(stats).length) {
      record = usageRecord(account, account.modelLabel || model, stats, history, text,
        Math.round(performance.now() - started), complete);
      if (record.estimated.includes('input')) record.input += extraInput;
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

/** Only opted-in fallbacks can receive the same turn. A shared API key requires a distinct model at the same endpoint. */
// Keep inference independent of the plugin catalog. An approved transform
// belongs to one turn and cannot read or change provider authentication.
import {trackPrompt} from './chat-backup.js';
import {englishHistory} from './english-work.js';
const promptHooks = new WeakMap();
export function setPromptRefresh(signal, prefix, render) {
  if (!render) return promptHooks.delete(signal);
  promptHooks.set(signal, {prefix, render});
}
const historyHooks = new WeakMap();
export function setHistoryTransform(signal, transform) {
  if (transform) historyHooks.set(signal, transform);
  else historyHooks.delete(signal);
}

export async function generate({accounts, worker, taskNumber, messages, recovery, park, image, media = [], mediaConfirmed = false, translation = false,
  signal, onStatus, onToken, onUsage, onLimits, onRecovery, onTopUp, onPhase}) {
  if (!accounts?.length || accounts[0].enabled === false) {
    throw new ProviderError('Choose an enabled primary profile.');
  }
  if (!Array.isArray(messages) || messages.at(-1)?.role !== 'user' ||
      messages.some(m => !['system', 'assistant', 'user'].includes(m?.role) || typeof m.content !== 'string')) {
    throw new ProviderError('Expected text history ending with a user request.');
  }
  const initial = messages.map(({role, content}) => ({role, content}));
  if (!Array.isArray(media)) throw new ProviderError('Invalid attachment list.');
  if (media.length && (mediaConfirmed !== true || image !== undefined)) {
    throw new ProviderError('Confirm media attachments in a separate chat request.');
  }
  // Retain only the confirmed bytes throughout a possible wait. Never add
  // attachments to history or inherit the filename as part of the prompt.
  media = media.map(({kind, mime, size, data}) => ({kind, mime, size, data}));
  const extraInput = image !== undefined ? 2048 : validateMedia(media, accounts[0]);

  const usedIds = new Set(), usedKeys = new Map();
  const route = accounts.filter((account, index) => {
    const key = account.key?.trim();
    if (account.enabled === false || (index && account.fallback !== true) || usedIds.has(account.id)) return false;
    if (index && media.length && !supportsMedia(media, account)) {
      onStatus?.('Skipped a fallback without support for all attachments.');
      return false;
    }
    const model = account.model?.trim() || presets.find(p => p.id === account.provider)?.model;
    if (key) {
      const seen = usedKeys.get(key);
      if (seen && (!account.model?.trim() || seen.provider !== account.provider
          || seen.baseUrl !== account.baseUrl || seen.models.has(model))) return false;
      if (!seen) usedKeys.set(key, {provider:account.provider, baseUrl:account.baseUrl, models:new Set([model])});
      else seen.models.add(model);
    }
    usedIds.add(account.id);
    return true;
  });

  let waited = false;
  // An interactive turn shares cooldowns between its workers. Only retry
  // confirmed rejections, never a lost response or an interrupted stream.
  const keyOf=a=>JSON.stringify([a.id,a.model])
  const blocked=new Map();
  const savedOrder=route.slice()
  const retryState=signal&&recovery instanceof Map?recovery:null
  const suspend=park??(p=>p)
  function notifyRoute(a,kind,until){
    if(retryState&&typeof window!=='undefined')window.dispatchEvent(new CustomEvent('mygent:cooldown',{detail:{id:a.id,model:a.model,kind,until}}))
  }
  function remember(account,error){
    if(!retryState)return
    const key=keyOf(account)
    const old=retryState.get(key)
    if(old?.until===Infinity)return
    if(error.category==='payment'){
      retryState.set(key,{until:Infinity})
    }else if(error.category==='rate-limit'||error.category==='budget'&&error.until>Date.now()){
      retryState.set(key,{until:error.until>Date.now()?error.until:Date.now()+300000})
    }else if([502,503].includes(error.status)){
      const attempt=old?.attempt||0
      const delay=[5,10,15,30][Math.min(attempt,3)]*60000
      retryState.set(key,{attempt:attempt+1,until:Math.max(Date.now()+delay,error.until||0)})
    }
    const wait=retryState.get(key)
    if(wait)notifyRoute(account,wait.until===Infinity?'payment':wait.attempt?'error':'quota',wait.until)
  }
  async function pause(account,until){
    const id=Symbol('wait')
    const label=account.label||account.provider
    const broadcast=value=>{if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('mygent:pause',{detail:{id,label,until:value}}))}
    broadcast(until)
    try{
      onStatus?.(label+' · Paused until '+new Date(until).toLocaleTimeString('en-US')+' · The request will resume automatically.')
      onPhase?.('Waiting for retry',account.id)
      while(until>Date.now())await waitForReset(Math.min(2147483647,until-Date.now()),signal)
    }finally{broadcast(0)}
  }
  for (let index = 0; index < route.length;) {
    signal?.throwIfAborted();
    if(retryState && index===0){
      const now=Date.now()
      const ready=savedOrder.filter(a=>!(retryState.get(keyOf(a))?.until>now))
      if(!ready.length){
        const [next,until]=savedOrder.map(a=>[a,retryState.get(keyOf(a)).until]).sort((a,b)=>a[1]-b[1])[0]
        if(!Number.isFinite(until)){
          if(!onTopUp)throw httpError(402)
          // No timer or inference while every route requires payment. Hand
          // only display metadata to the UI and re-arm only the chosen route.
          const rows=savedOrder.map(({label,provider,model,modelLabel})=>({label,provider,model,modelLabel}))
          onPhase?.('Waiting for balance')
          const selected=await suspend(onTopUp(rows,signal,taskNumber??worker?.number))
          signal.throwIfAborted()
          const account=Number.isInteger(selected)&&savedOrder[selected]
          if(!account)throw httpError(402)
          const key=keyOf(account)
          if(retryState.get(key)?.until===Infinity){
            forgetBalance(account.id)
            retryState.delete(key)
            notifyRoute(account,'ready',0)
          }
          continue
        }
        await suspend(pause(next,until))
        continue
      }
      route.splice(0,route.length,...ready)
    }
    const pending=checking.get(profileKey(route[index].provider,route[index].cliProfile));
    if(pending)await pending.catch(()=>{});
    const hints=await quotaPlan(route.slice(index),signal);
    signal?.throwIfAborted();
    // Defer, don't drop, nearly spent routes. Preserve the approved order
    // among eligible successors and retain a working last resort.
    if(hints.get(route[index].id)?.used>=98){
      const next=route.findIndex((a,i)=>i>index&&(hints.get(a.id)?.used??0)<98);
      if(next>=0){
        route.splice(index,0,...route.splice(next,1));
        onStatus?.('Allowance nearly spent · continuing on an approved backup.');
      }
    }
    const account = route[index];
    const hint=hints.get(account.id);
    blocked.delete(account)
    const label = presets.find(p => p.id === account.provider)?.label;
    account.onActive?.()
    onPhase?.('Running',account.id)
    onStatus?.((index ? 'Fallback · ' : 'Request · ') + label);
    try {
      if(hint?.kind==='credit'&&hint.used>=100)throw httpError(402);
      // Recompose only the original host prefix. Planner/worker requests have
      // their own isolated prompts. Keep role-specific action protocols intact.
      const hook = !translation && promptHooks.get(signal);
      let current = messages;
      if (hook && initial[0].role === 'system' && initial[0].content.startsWith(hook.prefix)) {
        const content = await hook.render(account) + initial[0].content.slice(hook.prefix.length);
        current = [{role:'system',content}, ...messages.slice(1)];
      }
      signal?.throwIfAborted();
      const source = (translation ? current : historyHooks.get(signal)?.(current)??current).map(({role, content}) => ({role, content}));
      const history = translation ? source : await englishHistory(signal,source,async messages=>{
        trackPrompt(signal,messages);
        return attempt({account,worker,history:messages,media:[],extraInput:0,
          input:messages.reduce((n,m)=>n+estimate(m.content),0),signal,onStatus,onUsage,onLimits});
      });
      const prepared=translation?history:withPressure(history,hint);
      const input = prepared.reduce((n, m) => n + estimate(m.content), extraInput);
      trackPrompt(signal,prepared);
      const result=await attempt({account, worker, history:prepared, image, media, extraInput, input, signal, onStatus, onToken, onUsage, onLimits});
      if(retryState && !(retryState.get(keyOf(account))?.until>Date.now())&&retryState.delete(keyOf(account)))notifyRoute(account,'ready',0)
      return result
    } catch (error) {
      signal?.throwIfAborted();
      if (!(error instanceof ProviderError) || !error.retryable) throw error;
      remember(account,error)
      onStatus?.(label + ' · ' + error.message);
      const waitMs = Math.max(0, (error.until || 0) - Date.now());
      const canWait = !waited && !!error.until && error.waitMs > 0 && waitMs <= error.waitMs;
      const canSwitch = index + 1 < route.length;
      if(['budget','rate-limit'].includes(error.category)&&error.until>Date.now()&&error.until-Date.now()<=31*86400000)
        blocked.set(account,error.until)
      const choice = error.category==='payment'&&canSwitch?'switch':
        await onRecovery?.({category: error.category, waitMs, canWait, canSwitch, signal});
      signal?.throwIfAborted();
      if (choice === 'stop') throw error;
      if (canWait && !(choice === 'switch' && canSwitch)) {
        waited = true;
        await suspend(pause(account,error.until));
      } else if (canSwitch) {
        index++;
      } else if(retryState && savedOrder.every(a=>retryState.get(keyOf(a))?.until>Date.now())){
        index=0
      } else if(signal && blocked.size && typeof window!=='undefined' && !retryState) {
        const [next,until]=[...blocked].sort((a,b)=>a[1]-b[1])[0]
        index=route.indexOf(next)
        await pause(next,until)
      } else {
        throw error;
      }
    }
  }
}

// engine.js serializes the actual GGUF calls, including local assistance.
generate.serializesLocalInference=true
