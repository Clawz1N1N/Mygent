import {t} from './lang.js';
import {$, node} from './ui.js';
import {estimate, totals} from './usage.js';
import {presets,isSubscription,readSubscription} from './providers.js';

const number = new Intl.NumberFormat('en-US');
const compact = new Intl.NumberFormat('en-US', {notation:'compact', maximumFractionDigits:1});
const clock = new Intl.DateTimeFormat('en-US', {hour:'2-digit', minute:'2-digit'});
const full = new Intl.DateTimeFormat('en-US', {dateStyle:'medium', timeStyle:'medium'});
const seconds = ms => ms == null ? '' : ms < 1000 ? ms + ' ms' : number.format(Math.round(ms / 100) / 10) + ' s';
const names = new Map(presets.map(p => [p.id, p.label]));
const service = a => names.get(a.provider) ?? a.provider;
const alias = a => a.label && a.label !== service(a) ? service(a) + ' · ' + a.label : service(a);
const labelFor = key => t(key === 'cached' ? 'cache' : key);
const join = values => values.filter(Boolean).join(' · ');

function value(t, key, fmt = number) {
  if (key === 'cached') {
    if (!t.unknownCache) return fmt.format(t.cached);
    return t.cached ? '≥' + fmt.format(t.cached) : '—';
  }
  return t.estimated[key] ? '≈' + fmt.format(t[key] + t.estimated[key]) : fmt.format(t[key]);
}

function breakdown(t, short = false) {
  const fmt = short ? compact : number;
  return join(['input','output','cached'].map(key => labelFor(key) + ' ' + value(t, key, fmt)));
}

function table(records) {
  const t = totals(records);
  const grid = node('div', null, 'token-grid');
  for (const key of ['input','output','cached']) {
    const cell = node('div');
    cell.append(node('small', labelFor(key)), node('strong', value(t, key)));
    if (t.estimated[key]) cell.append(node('small', number.format(t[key]) + ' + ≈' + number.format(t.estimated[key])));
    if (key === 'cached' && t.unknownCache)
      cell.append(node('small', 'Missing data for ' + t.unknownCache + (t.unknownCache === 1 ? ' call' : ' calls')));
    grid.append(cell);
  }
  return grid;
}

export function metadata(m, accounts) {
  const info = node('details', null, 'turn-info');
  const title = node('summary');
  const details = node('div');
  info.append(title, details);
  if (m.time == null) {
    title.textContent = 'Time and token counts unavailable';
    details.textContent = 'No statistics saved for this message.';
    return info;
  }
  const time = node('time', clock.format(m.time));
  time.dateTime = new Date(m.time).toISOString();
  time.title = full.format(m.time);
  title.append(time);
  details.append(node('div', full.format(m.time) + ' · Characters ' + number.format(m.content.length)));
  if (m.role === 'user') {
    title.append(' · ' + (m.command ? 'Local command' : '≈' + number.format(estimate(m.content)) + ' tokens'));
    if (m.files) title.append(' · Files ' + m.files);
    if (!m.command) details.append(node('small', 'Message text estimate. The reply records the full model input once.'));
  } else {
    const calls = m.usage ?? m.archivedUsage ?? [];
    const models = [...new Set(calls.map(r => r.model))];
    const result = calls.length ? join([models.join(', '), breakdown(totals(calls))]) :
      m.usage || m.archivedUsage ? 'Local · no model' : 'Unknown token count';
    title.append(' · ' + join([result, seconds(m.elapsed), m.interrupted && 'Interrupted']));
    for (const r of calls) {
      const account = accounts.find(a => a.id === r.accountId);
      const origin = account ? alias(account) : r.provider ? service(r) + ' · former profile' : 'Archive';
      details.append(node('strong', join([origin, r.model, seconds(r.elapsed), !r.complete && 'Incomplete response'])));
      details.append(node('div', breakdown(totals([r]))));
      if(Number.isSafeInteger(r.systemChars)&&Number.isSafeInteger(r.systemEstimate)){
        const label=document.documentElement.lang==='uk'?'Системні інструкції · символів ':'System prompt · characters '
        details.append(node('small',label+number.format(r.systemChars)+' · ≈'+number.format(r.systemEstimate)+(document.documentElement.lang==='uk'?' токенів':' tokens')))
      }
      details.append(node('small', join([
        r.estimated.length === 2 ? 'Estimated from text length' : r.estimated.length ? 'Provider counts and estimates ≈' : 'Provider counts',
        r.written != null && 'Cache writes ' + number.format(r.written),
        r.reasoning != null && 'Reasoning tokens ' + number.format(r.reasoning),
      ])));
    }
    if (calls.length) details.append(node('small', 'Input includes cached tokens. A dash marks unavailable data.'));
  }
  return info;
}

function windowName(w, key) {
  if (w.description) return w.description;
  const mins = w.windowDurationMins;
  if (!mins) return key === 'primary' ? 'Primary window' : 'Secondary window';
  if (mins === 10080) return 'Week';
  if (mins % 1440 === 0) return mins / 1440 + ' days';
  return mins % 60 ? mins + ' min' : mins / 60 + ' hr';
}
function remaining(w) {
  return Number.isFinite(w.usedPercent) ? number.format(Math.max(0,Math.min(100,100-w.usedPercent))) + '%' : '—';
}
const windows = item => ['primary','secondary'].filter(k => item?.[k]).map(k => ({
  ...item[k], name:windowName(item[k], k),
}));
function subscription(box, state, refresh, label, provider) {
  const row = node('div', null, 'row');
  const button = node('button', state.checking ? 'Checking…' : 'Refresh', 'push');
  button.disabled = state.checking;
  button.onclick = refresh;
  row.append(node('strong', provider==='codex'?'ChatGPT · '+label:label), button);
  box.append(row);
  const status = state.status;
  if (state.error) box.append(node('small', state.error));
  if (!status) return;
  const access = provider==='copilot'?(status.login==='copilot'?'GitHub · '+(status.username||'Signed in'):'Sign in with GitHub'):status.login === 'antigravity' ? 'Quota checked' : status.login !== 'chatgpt' ? 'Signed out of ChatGPT' :
    status.ordinaryUsageAllowed === false ? 'Requests blocked' :
    status.ordinaryUsageAllowed ? 'Requests permitted' : 'Access unconfirmed';
  box.append(node('small', join([access, 'Checked ' + full.format(state.at)])));
  let any = false;
  for (const item of [status, ...(status.additional ?? [])]) {
    for (const w of windows(item)) {
      any = true;
      const reset = w.resetsAt * 1000;
      const label = join([item.name ?? 'Codex', w.name, 'Remaining ' + remaining(w)]);
      box.append(node('div', label, 'quota-label'));
      if (Number.isFinite(w.usedPercent)) {
        const bar = node('progress');
        bar.max = 100;
        bar.value = Math.max(0,100-w.usedPercent);
        bar.setAttribute('aria-label', label);
        box.append(bar);
      }
      if (reset > 0 && reset < 8640000000000000) box.append(node('small', 'Resets ' + full.format(reset)));
    }
  }
  if (!any) box.append(node('small', 'The service did not report any quota windows.'));
}

const apiFields = {requests:'Requests',tokens:'Tokens','input-tokens':'input','output-tokens':'output'};
function accountDetails(a, records, limits) {
  const section = node('details', null, 'usage-account');
  const heading = node('summary', join([alias(a), a.enabled === false && 'disabled']));
  heading.append(node('small', records.length ? breakdown(totals(records)) : 'No requests · ' + a.model));
  section.append(heading);
  if (isSubscription(a.provider)) {
    section.append(node('small', 'Subscription · '+a.label));
  } else if (limits?.api.length) {
    section.append(node('strong', 'API limits remaining · ' + full.format(limits.at)));
    for (const l of limits.api) section.append(node('small', join([
      l.field.endsWith('-tokens') ? labelFor(apiFields[l.field]) : apiFields[l.field], number.format(l.remaining) + ' of ' + number.format(l.limit), l.reset && 'Resets ' + l.reset,
    ])));
  } else {
    const local = ['local-hf','browser','ollama'].includes(a.provider);
    section.append(node('small', local ? 'Local · no subscription' : 'No API limit data.'));
  }
  const byModel = new Map();
  for (const r of records) {
    if (!byModel.has(r.model)) byModel.set(r.model, []);
    byModel.get(r.model).push(r);
  }
  for (const [model, calls] of byModel) {
    section.append(node('strong', model + ' · Requests ' + calls.length), table(calls));
  }
  return section;
}

// Local calendar boundaries keep a late-night reply on the right day through DST changes.
function periodStart(time, weekly) {
  const d = new Date(time);
  d.setHours(0, 0, 0, 0);
  if (weekly) d.setDate(d.getDate() - (d.getDay() + 6) % 7);
  return d;
}

function series(chats, weekly, now) {
  const last = periodStart(now, weekly);
  const count = weekly ? 8 : 7;
  const buckets = new Map();
  for (let i = count - 1; i >= 0; i--) {
    const start = new Date(last);
    start.setDate(start.getDate() - i * (weekly ? 7 : 1));
    buckets.set(+start, []);
  }
  for (const chat of chats) for (const m of chat.messages) {
    if (!m.usage?.length || !Number.isFinite(m.time) || m.time > now) continue;
    buckets.get(+periodStart(m.time, weekly))?.push(...m.usage);
  }
  return Array.from(buckets, ([start, calls]) => {
    const stats = totals(calls);
    const input = stats.input + stats.estimated.input;
    const output = stats.output + stats.estimated.output;
    return {start, stats, requests:calls.length, input, output, total:input + output};
  });
}

const dates = new Intl.DateTimeFormat('en-US', {month:'short', day:'numeric'});
const dayName = new Intl.DateTimeFormat('en-US', {weekday:'short'});
const weekDate = new Intl.DateTimeFormat('en-US', {month:'numeric', day:'numeric'});
function chart(chats, state) {
  const box = node('section', null, 'usage-chart');
  const head = node('div', null, 'row');
  const title = node('strong');
  const plot = node('div', null, 'usage-plot');
  const legend = node('div', null, 'usage-legend');
  const detail = node('output');
  detail.setAttribute('aria-live', 'polite');
  const daily = node('button', 'Daily', 'push');
  const weekly = node('button', 'Weekly');
  head.append(title, daily, weekly);
  for (const key of ['input','cached','output']) legend.append(node('span', labelFor(key), 'series-' + key));
  box.append(head, legend, plot, detail);

  function render() {
    title.textContent = state.weekly ? 'Last 8 weeks' : 'Last 7 days';
    daily.setAttribute('aria-pressed', String(!state.weekly));
    weekly.setAttribute('aria-pressed', String(state.weekly));
    plot.replaceChildren();
    const now = Date.now();
    const data = series(chats, state.weekly, now);
    const peak = Math.max(1, ...data.map(d => d.total));
    const selected = data.find(d => d.start === state.selected) ?? data.findLast(d => d.requests) ?? data.at(-1);

    for (const d of data) {
      const end = new Date(d.start);
      end.setDate(end.getDate() + 6);
      const period = state.weekly ? dates.formatRange(d.start, Math.min(+end, now)) : dates.format(d.start);
      const column = node('button', null, 'usage-column');
      const stack = node('span', null, 'usage-stack');
      // Shade only the reported cache subset. Missing cache counts stay unclassified.
      const cached = Math.min(d.input, d.stats.cached);
      for (const [key, count] of [['output',d.output], ['input',d.input-cached], ['cached',cached]]) {
        const part = node('span', null, 'series-' + key);
        part.style.height = (100 * count / peak) + '%';
        stack.append(part);
      }
      const estimate = d.stats.estimated.input || d.stats.estimated.output ? '≈' : '';
      const total = estimate + number.format(d.total);
      const summary = join([period, total + ' tokens', breakdown(d.stats), 'Requests ' + d.requests]);
      column.setAttribute('aria-label', summary);
      column.setAttribute('aria-pressed', String(d === selected));
      column.title = summary;
      column.append(node('span', estimate + compact.format(d.total)), stack,
        node('span', (state.weekly ? weekDate : dayName).format(d.start)));
      column.onclick = () => {
        state.selected = d.start;
        for (const other of plot.children) other.setAttribute('aria-pressed', String(other === column));
        detail.textContent = summary;
      };
      plot.append(column);
      if (d === selected) detail.textContent = summary;
    }
  }
  daily.onclick = weekly.onclick = e => {
    state.weekly = e.currentTarget === weekly;
    state.selected = null;
    render();
  };
  render();
  return box;
}

import {canSubscribe} from './subscription-link.js';
export function initUsage(chats, current, route) {
  const open = $('usageOpen'), dialog = $('usageDialog'), body = $('usageBody');
  const sessions = new Map(), rates = new Map();
  const chartState = {weekly:false, selected:null};
  const sessionKey=a=>a.provider+'@'+(a.cliProfile||'');
  const connected = () => {
    const list = new Map();
    for (const a of route.accounts()) {
      if (!a.enabled || !isSubscription(a.provider)) continue;
      const key = sessionKey(a);
      if (!sessions.has(key)) sessions.set(key, {});
      if (!list.has(key)) list.set(key, {key,profile:a.cliProfile||'',provider:a.provider,label:a.label,state:sessions.get(key)});
    }
    return [...list.values()];
  };
  function draw() {
    const records = [], active = [];
    for (const chat of chats) for (const message of chat.messages) {
      if (!message.usage) continue;
      records.push(...message.usage);
      if (chat === current()) active.push(...message.usage);
    }
    const t = totals(records);
    const subscriptions = connected();
    const summary = subscriptions.filter(s=>s.provider==='codex').map(({label,state}) => label+' · '+(windows(state.status).map(w => w.name + ' ' + remaining(w)).join(' · ')||'limits')).join(' | ');
    open.replaceChildren(node('span', breakdown(t, true), 'usage-wide'),
      node('span', '↓' + value(t,'input',compact) + ' ↑' + value(t,'output',compact) + ' C ' + value(t,'cached',compact), 'usage-narrow'));
    if (summary) open.append(node('small', 'Remaining · ' + summary));
    open.title = join(['Token usage across saved chats', breakdown(t), summary && 'Remaining ' + summary]);
    open.setAttribute('aria-label', open.title);
    if (!dialog.open) return;
    const expanded = new Set(Array.from(body.querySelectorAll('details[open]'), el => el.dataset.id));
    body.replaceChildren(node('strong','All saved chats · Requests ' + records.length), table(records));
    if (active.length) body.append(node('small', 'This chat · ' + breakdown(totals(active))));
    body.append(chart(chats, chartState));
    body.append(node('p', 'Input includes cached tokens. ≈ marks estimates, ≥ marks partial cache counts and a dash marks missing data. Commands, imports and messages without statistics are excluded.'));
    for(const entry of subscriptions)subscription(body,entry.state,()=>refresh(entry),entry.label,entry.provider);
    body.append(node('h3', 'Accounts and models'));
    const groups = new Map(route.accounts().map(a => [a.id,{a, records:[]}]));
    for (const r of records) {
      if (!groups.has(r.accountId)) groups.set(r.accountId, {a:{provider:r.provider, label:'Former profile'}, records:[]});
      groups.get(r.accountId).records.push(r);
    }
    for (const [id, group] of groups) {
      const el = accountDetails(group.a, group.records, rates.get(id));
      el.dataset.id = id;
      el.open = expanded.has(id);
      body.append(el);
    }
  }
  async function refresh({profile, provider, state:codex}) {
    if (codex.checking) return;
    const agy=provider==='antigravity';
    const service=provider==='copilot'?'GitHub Copilot':agy?'Google Antigravity':'ChatGPT';
    const help='Check '+service+' under Settings → Models → OAuth and reconnect your account.';
    if (!canSubscribe(provider,profile)) {
      delete codex.status;
      codex.error = help;
      route.healthChanged?.();
      return draw();
    }
    codex.error = '';
    codex.checking = true;
    route.healthChanged?.();
    draw();
    try {
      const {busy,status}=await readSubscription(provider,profile);
      if (busy) {
        codex.error = 'CLI busy. Refresh after the response.';
        return;
      }
      if (!status?.login) throw Error();
      codex.status = status;
      route.identity?.(provider,profile,status);
      codex.at = Date.now();
    } catch {
      codex.error = help;
    } finally {
      codex.checking = false;
      if(codex.error)delete codex.status;
      route.healthChanged?.();
      draw();
    }
  }
  route.subscription = (a,recheck=false) => {
    const key=sessionKey(a);
    const entry=connected().find(item=>item.key===key);
    if(entry&&recheck)refresh(entry);
    return entry?.state;
  };
  function onLimits(id, {codex:status, api, httpStatus, refresh:recheck}) {
    const account=route.accounts().find(a=>a.id===id);
    if(recheck&&account)route.subscription(account,true);
    if (status && account) {
      const profile=connected().find(item=>item.key===sessionKey(account));
      if(profile) Object.assign(profile.state, {status,at:Date.now(),error:''});
      route.healthChanged?.();
    }
    if(httpStatus)route.httpStatus?.(id,httpStatus);
    if (api) rates.set(id, {api,at:Date.now()});
  }
  open.onclick = () => {
    dialog.showModal();
    draw();
    for(const entry of connected())if(!entry.state.at||Date.now()-entry.state.at>30000)refresh(entry);
  };
  window.addEventListener('mygent:accounts-changed', draw);
  window.addEventListener('mygent:desktop-disconnected',event=>connected().filter(c=>c.provider===event.detail).forEach(refresh));
  window.addEventListener('mygent:language', draw);
  draw();
  return {draw, onLimits};
}
