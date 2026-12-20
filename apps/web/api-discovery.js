import {endpoint, presets, reasoningOptions, isSubscription} from './providers.js';
import {canSubscribe,subscriptionFetch} from './subscription-link.js';

const levels = reasoningOptions({});
const media = ['image','video','audio'];
const isAPI = id => !isSubscription(id) && !['browser','local-hf'].includes(id);
const count = (...candidates) => candidates.find(n => Number.isSafeInteger(n) && n > 0 && n <= 1e9) ?? 0;
const list = values => Array.isArray(values) ? values.filter(v => typeof v === 'string').map(v => v.toLowerCase()) : [];

export function modelMetadata(item) {
  const caps = item.capabilities ?? {};
  const formats = list(item.input_modalities ?? item.inputModalities ?? item.supported_input_modalities ?? item.architecture?.input_modalities
    ?? item.modalities?.input ?? caps.input_modalities ?? caps.inputModalities);
  for (const type of media) {
    if (caps[type] === true || (type === 'image' && (caps.vision === true || caps.image_input?.supported))) {
      formats.push(type);
    }
  }
  const efforts = list(item.reasoning_efforts ?? item.reasoning?.supported_efforts ?? item.reasoning?.efforts ?? caps.reasoning_efforts)
    .map(level => level === 'none' ? 'off' : level);
  const reasoningLevels = levels.filter(level => efforts.includes(level) || caps.effort?.[level]?.supported === true);
  const supportsReasoning = reasoningLevels.length > 0 || item.thinking === true || caps.reasoning === true
    || caps.thinking?.supported === true || list(item.supported_parameters).some(p => p === 'reasoning' || p === 'reasoning_effort');
  const live=Array.isArray(item.providers)?item.providers.filter(p=>p?.status==='live'):[];
  const smallest=key=>live.length&&live.every(p=>count(p[key]))?Math.min(...live.map(p=>p[key])):0;
  return {
    maxInput: count(item.inputTokenLimit, item.max_input_tokens, item.max_input_token_count, item.context_length,
      item.context_window, item.max_context_window, item.max_context_length, item.limits?.max_input_tokens, smallest('context_length')),
    maxOutput: count(item.outputTokenLimit, item.max_output_tokens, item.max_output_token_count, item.max_completion_tokens,
      item.top_provider?.max_completion_tokens, item.limits?.max_output_tokens, item.max_tokens, smallest('max_completion_tokens')),
    modalities: formats.length ? ['text', ...media.filter(t => formats.includes(t))] : [],
    reasoning: 'auto', reasoningLevels, supportsReasoning,
  };
}

function descriptor({provider, baseUrl, key}) {
  const preset = presets.find(p => p.id === provider);
  if (!preset || !isAPI(provider)) throw Error('Choose an API provider.');
  const base = endpoint({baseUrl}, preset);
  const token = provider === 'ollama' ? '' : key?.trim();
  if (!token && !['custom','ollama'].includes(provider)) throw Error('Enter an API key first.');
  const headers = {Accept:'application/json'};
  if (provider === 'google') headers['x-goog-api-key'] = token;
  else if (provider === 'anthropic') {
    headers['x-api-key'] = token;
    headers['anthropic-version'] = '2023-06-01';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
  } else if (token) headers.Authorization = 'Bearer ' + token;
  const url = new URL(provider === 'github' ? '/catalog/models' : base + '/models', base);
  return {url, headers, token};
}

// One metadata request at most. No pagination, inference, or API error bodies in UI.
export async function checkAPI(account) {
  if (!account.key && !['custom','ollama'].includes(account.provider))
    return {state:'unknown',message:account.oauth?'Sign in again for this tab':'Enter a key for this tab'};
  try {
    const {url,headers} = descriptor(account);
    const router = account.provider === 'openrouter';
    if (router) url.pathname = '/api/v1/key'; // /models is public.
    const hf=account.provider==='huggingface';
    const target=hf?(account.oauth?'https://huggingface.co/oauth/userinfo':'https://huggingface.co/api/whoami-v2'):url.href;
    const response = await fetch(target, {headers,signal:AbortSignal.timeout(9000),
      credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'});
    if (!response.ok) {
      const state = [401,403].includes(response.status) ? 'error' : 'unknown';
      return {state,message:'HTTP ' + response.status + (state==='error'?' · Access denied':' · Check unavailable')};
    }
    const body = await response.json();
    if(hf){
      const name=account.oauth?body?.preferred_username:body?.name;
      if(!/^[a-zA-Z0-9_-]{1,96}$/.test(name||''))throw Error();
      return {state:'ok',message:'Hugging Face · '+name+' · generation untested'};
    }
    if (router ? !body?.data || typeof body.data.label !== 'string' :
      !Array.isArray(Array.isArray(body) ? body : body?.models ?? body?.data)) throw Error();
    if(router){
      const {limit,limit_remaining,limit_reset}=body.data;
      if(Number.isFinite(limit)&&limit>0&&Number.isFinite(limit_remaining)&&limit_remaining>=0&&limit_remaining<=limit){
        const used=Math.round(1000*(1-limit_remaining/limit))/10;
        const period=['daily','weekly','monthly'].includes(limit_reset)?limit_reset:'key limit';
        return {state:limit_remaining?'ok':'error',message:limit_remaining?'Key verified':'Key limit reached',
          windows:[{compact:period+' '+used+'%',details:'$'+limit_remaining+' of $'+limit+' remaining · '+period}]};
      }
    }
    return {state:'ok',message:router?'Key verified':'Model list reachable · generation untested'};
  } catch {
    return {state:'unknown',message:'Check failed · verify network, endpoint and CORS'};
  }
}

const cliCatalog=id=>['codex','copilot','antigravity'].includes(id);
// Group only siblings from the same provider catalog. A single model ending
// in '-high' or a genuine unsuffixed model keeps its exact provider ID.
export function subscriptionCatalog(provider,result) {
  const ids=new Set(result.models.filter(id=>typeof id==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,119}$/.test(id)));
  const rows=new Map();
  for(const model of ids) {
    const variant=provider==='antigravity'&&/^(.+)-(none|off|minimal|low|medium|high|xhigh|max)$/.exec(model);
    if(variant&&!ids.has(variant[1])){
      const [,base]=variant;
      const level=variant[2]==='none'?'off':variant[2];
      if(!rows.has(base))rows.set(base,{model:base,variants:{}});
      rows.get(base).variants[level]=model;
      continue;
    }
    const row={model};
    if(provider==='codex'){
      const {reasoningLevels}=modelMetadata({reasoning_efforts:result.efforts?.[model]});
      if(reasoningLevels.length)row.reasoningLevels=reasoningLevels;
    }
    rows.set(model,row);
  }
  return [...rows.values()].map(row=>{
    if(!row.variants)return row;
    const options=levels.filter(level=>Object.hasOwn(row.variants,level));
    if(options.length===1)return {model:row.variants[options[0]]};
    return {...row,reasoningLevels:options};
  });
}

async function cliModels({provider,cliProfile=''},signal){
  if(!canSubscribe(provider,cliProfile))throw Error('Connect Mygent desktop to list models.');
  if(cliProfile&&(!['codex','antigravity'].includes(provider)||!/^[a-zA-Z0-9_-]{1,40}$/.test(cliProfile)))throw Error('Invalid subscription profile.');
  const path='/bridge/'+(provider==='antigravity'?'agy':provider)+'-models'+(cliProfile?'/'+cliProfile:'');
  const response=await subscriptionFetch(path,{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',signal,
    headers:{'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},body:'{}'});
  if(response.status===409)throw Error('The CLI is busy. Retry after the current check or reply.');
  if(!response.ok)throw Error('Start the local subscription client and sign in first.');
  const {result}=await response.json();
  if(!Array.isArray(result?.models)||result.models.length>500)throw Error('The CLI could not list models. Check your login and SDK version.');
  const rows=subscriptionCatalog(provider,result);
  if(typeof result.displayName==='string'&&rows.length)rows[0].displayName=result.displayName;
  return rows;
}

export async function fetchModels(account, signal) {
  const {provider} = account;
  if(cliCatalog(provider))return cliModels(account,signal);
  const {url, headers, token} = descriptor(account);
  const result = new Map();
  const pages = new Set();
  for (;;) {
    if (pages.has(url.href) || pages.size >= 30) throw Error('Model pagination was incomplete. Enter a model ID manually.');
    pages.add(url.href);
    const response = await fetch(url.href, {headers, signal, credentials:'omit', redirect:'error',
      referrerPolicy:'no-referrer', cache:'no-store'});
    if (!response.ok) throw Error('Model list unavailable (HTTP ' + response.status + '). Check the key and base URL.');
    const payload = await response.json();
    const rows = Array.isArray(payload) ? payload : payload?.data ?? payload?.models;
    if (!Array.isArray(rows)) throw Error('This endpoint did not return a model list.');
    for (const row of rows) {
      const id = row?.id ?? row?.name;
      if (typeof id !== 'string') continue;
      const model = provider === 'google' ? id.replace(/^models\//, '') : id;
      if (!/^[\w./:@+-]{1,180}$/.test(model) || (token && model.includes(token))) continue;
      if (provider === 'google' && Array.isArray(row.supportedGenerationMethods)
          && !row.supportedGenerationMethods.includes('generateContent')) continue;
      result.set(model, {model, ...modelMetadata(row)});
      if (result.size > 5000) throw Error('More than 5,000 models returned. Enter a model ID manually.');
    }
    // Keep every request on the validated endpoint. A response can supply a
    // cursor, never the URL to which an API key is sent.
    const cursor = provider === 'google' ? payload.nextPageToken
      : provider === 'anthropic' && payload.has_more ? payload.last_id : undefined;
    if (!cursor) break;
    if (typeof cursor !== 'string' || cursor.length > 2048 || (token && cursor.includes(token))) {
      throw Error('Invalid model list cursor.');
    }
    url.searchParams.set(provider === 'google' ? 'pageToken' : 'after_id', cursor);
  }
  return [...result.values()].sort((a,b) => a.model.localeCompare(b.model));
}

const $ = id => document.getElementById(id);
function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function button(text, action) {
  return Object.assign(node('button', text), {type:'button', onclick:action});
}
function label(text, control) {
  const el = node('label', text);
  el.append(control);
  return el;
}

function controls(prefix) {
  const root = node('div', '', 'model-capabilities');
  const effort = node('select');
  effort.id = prefix + 'Reasoning';
  const allowed = node('details');
  const options = node('div', '', 'model-formats');
  allowed.append(node('summary','Available reasoning levels'), options,
    node('small','Leave all unchecked to allow any level. Unsupported options may cause API errors.'));
  const checks = levels.slice(1).map(level => {
    const el = node('label', '', 'row');
    const box = Object.assign(node('input'), {type:'checkbox', value:level});
    el.append(box, level);
    options.append(el);
    return box;
  });
  const selected = () => checks.filter(box => box.checked).map(box => box.value);
  function refreshEffort(value) {
    effort.replaceChildren();
    for (const level of reasoningOptions({reasoningLevels:selected()})) {
      effort.add(new Option(level === 'auto' ? 'Auto · provider default' : level, level, false, value === level));
    }
  }
  options.onchange = () => refreshEffort(effort.value);
  const inputs = ['Input','Output'].map(key => Object.assign(node('input'), {
    id:prefix + 'Max' + key, type:'number', min:'1', max:'1000000000', step:'1', placeholder:'Auto',
  }));
  const grid = node('div', '', 'model-caps-grid');
  grid.append(label('Max input tokens', inputs[0]), label('Max output tokens', inputs[1]));
  const formats = node('div', '', 'model-formats');
  const choices = ['auto', ...media].map(type => {
    const box = Object.assign(node('input'), {type:'checkbox', value:type});
    const el = node('label', '', 'row');
    el.append(box, type);
    formats.append(el);
    return box;
  });
  const [auto, ...manual] = choices;
  auto.onchange = () => {if (auto.checked) for (const box of manual) box.checked = false;};
  for (const box of manual) box.onchange = () => {if (box.checked) auto.checked = false;};
  const hint = node('small');
  root.append(label('Reasoning effort', effort), hint, allowed, grid,
    node('small', 'Native inputs alongside text. Auto leaves support unspecified.'), formats,
    node('small', 'Chat attachments require a checked input type and a compatible API. Enable only formats this model accepts.'));
  function write(data = {}) {
    for (const box of checks) box.checked = data.reasoningLevels?.includes(box.value) ?? false;
    refreshEffort(data.reasoning);
    inputs[0].value = count(data.maxInput) || '';
    inputs[1].value = count(data.maxOutput) || '';
    auto.checked = !data.modalities?.length;
    for (const box of manual) box.checked = data.modalities?.includes(box.value) ?? false;
    auto.onchange();
    const known = list(data.reasoningLevels).filter(v => levels.includes(v));
    hint.textContent = known.length ? 'Reported levels · ' + known.join(', ')
      : data.supportsReasoning ? 'Reasoning supported. Available levels were not listed.' : 'Reasoning support unconfirmed.';
  }
  function read() {
    return {reasoning:effort.value, reasoningLevels:selected(), maxInput:count(Number(inputs[0].value)), maxOutput:count(Number(inputs[1].value)),
      modalities:auto.checked ? [] : ['text', ...manual.filter(box => box.checked).map(box => box.value)]};
  }
  return {root, write, read, valid:() => inputs.every(el => el.reportValidity())};
}

let editor;
export function populateCapabilities(account) {
  editor?.write(account);
  editor?.update();
}
export function readCapabilities() {
  return editor?.read() ?? {};
}

export function attachDiscovery({addModels,oauthKey=()=>undefined}) {
  const details = node('details', '', 'api-settings');
  const fields = controls('account');
  details.append(node('summary', 'Model capabilities'), fields.root);
  const open = button('Fetch models', discover);
  open.id = 'fetchModels';
  $('keyLabel').after(open, details);
  const dialog = node('dialog');
  dialog.id = 'apiDiscovery';
  dialog.setAttribute('aria-labelledby', 'discoveryTitle');
  const heading = node('div', '', 'row');
  const title = node('h2', 'Fetch models');
  title.id = 'discoveryTitle';
  const close = button('Close', () => dialog.close());
  close.className = 'push';
  heading.append(title, close);
  const status = node('small');
  status.setAttribute('role','status');
  const list = node('div', '', 'api-list');
  const select = button('Select all', () => choose(true));
  const clear = button('Deselect all', () => choose(false));
  const toolbar = node('div', '', 'row');
  toolbar.append(select, clear);
  const active = controls('discovered');
  const panel = node('div', '', 'api-options');
  const name = node('strong');
  panel.append(name, active.root);
  const add = button('Add checked', save);
  add.id = 'addCheckedModels';
  add.className = 'primary';
  dialog.append(heading, status, toolbar, list, panel, add);
  document.body.append(dialog);

  let current, session, account, rows = [];
  function update() {
    const provider = $('provider').value;
    const applicable = isAPI(provider);
    details.hidden = !applicable;
    if (!applicable) details.open = false;
    open.hidden = !cliCatalog(provider) && (!applicable || !$('base').value.trim() ||
      (!['ollama','custom'].includes(provider) && !$('secret').value.trim() && !oauthKey(provider)));
  }
  editor = {...fields, update};
  for (const id of ['provider','base','secret']) {
    $(id).addEventListener('input', update);
    $(id).addEventListener('change', update);
  }
  $('edit').addEventListener('toggle', update);
  update();
  function refresh() {
    const count = rows.filter(r => r.checkbox.checked).length;
    status.textContent = count + ' selected · ' + rows.length + ' models.'+(isSubscription(account.provider)?' CLI capabilities are managed by your provider.':' Edit capabilities before or after adding.');
    add.disabled = !count;
  }
  function choose(checked) {
    for (const row of rows) row.checkbox.checked = checked;
    refresh();
  }
  function edit(row) {
    if (current && !active.valid()) return;
    current = row;
    name.textContent = row.model;
    panel.hidden = false;
    active.write(row);
  }
  const change = () => {if (current) Object.assign(current, active.read());};
  active.root.oninput = active.root.onchange = change;
  dialog.onclose = () => {
    session?.abort();
    session = current = account = undefined;
    list.replaceChildren();
    rows = [];
  };
  async function discover() {
    const controller = new AbortController();
    session = controller;
    const timer = setTimeout(() => controller.abort(), 30000);
    const provider=$('provider').value;
    account = {provider,key:oauthKey(provider)||$('secret').value.trim(),baseUrl:$('base').value.trim(),
      ...(provider==='codex'?{cliProfile:$('cliProfile').value.trim()}:{}),
      label:$('nickname').value.trim(), enabled:$('enabled').checked, fallback:$('fallback').checked};
    toolbar.hidden = panel.hidden = add.hidden = true;
    status.textContent = 'Fetching available models…';
    dialog.showModal();
    try {
      const models = await fetchModels(account, controller.signal);
      if (session !== controller || !dialog.open) return;
      if (!models.length) {
        status.textContent = 'No eligible models found. Close to enter a model ID manually.';
        return;
      }
      for (const model of models) {
        const checkbox = Object.assign(node('input'), {type:'checkbox', onchange:refresh});
        const item = node('label', '', 'row');
        item.append(checkbox, model.model);
        const row = {...model, checkbox};
        rows.push(row);
        const line = node('div', '', 'row');
        line.append(item);
        if(!cliCatalog(provider))line.append(button('Edit', () => edit(row)));
        list.append(line);
      }
      toolbar.hidden = add.hidden = false;
      refresh();
    } catch (error) {
      if (session !== controller) return;
      status.textContent = controller.signal.aborted ? 'Model discovery timed out.'
        : error.constructor === Error ? error.message
        : 'Could not load models. Check the key, base URL and browser access (CORS), or enter a model ID manually.';
    } finally {
      clearTimeout(timer);
    }
  }
  async function save() {
    if (current && !active.valid()) return;
    const picked = rows.filter(r => r.checkbox.checked);
    if (!picked.length) return;
    add.disabled = true;
    try {
      await addModels(picked.map(({checkbox, ...model}) => ({...account, ...model,
        label:account.label || presets.find(p => p.id === account.provider).label})));
      dialog.close();
      $('edit').close();
    } catch {
      status.textContent = 'Could not add these models. Check your account settings.';
      add.disabled = false;
    }
  }
}
