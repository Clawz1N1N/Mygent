import {$, node} from './ui.js';
import {estimate, totals} from './usage.js';
import {presets} from './providers.js';

const number = new Intl.NumberFormat('uk-UA');
const compact = new Intl.NumberFormat('uk-UA', {notation:'compact', maximumFractionDigits:1});
const clock = new Intl.DateTimeFormat('uk-UA', {hour:'2-digit', minute:'2-digit'});
const full = new Intl.DateTimeFormat('uk-UA', {dateStyle:'medium', timeStyle:'medium'});
const seconds = ms => ms == null ? '' : ms < 1000 ? ms + ' мс' : number.format(Math.round(ms / 100) / 10) + ' с';
const names = new Map(presets.map(p => [p.id, p.label]));
const service = a => names.get(a.provider) ?? a.provider;
const alias = a => a.label && a.label !== service(a) ? service(a) + ' · ' + a.label : service(a);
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
  return join(['Вхід ' + value(t, 'input', fmt), 'Вихід ' + value(t, 'output', fmt), 'Кеш ' + value(t, 'cached', fmt)]);
}

function table(records) {
  const t = totals(records);
  const grid = node('div', null, 'token-grid');
  for (const [key, name] of [['input','Вхід'], ['output','Вихід'], ['cached','Кеш']]) {
    const cell = node('div');
    cell.append(node('small', name), node('strong', value(t, key)));
    if (t.estimated[key]) cell.append(node('small', number.format(t[key]) + ' + ≈' + number.format(t.estimated[key])));
    if (key === 'cached' && t.unknownCache) cell.append(node('small', 'Немає даних для ' + t.unknownCache + ' зап.'));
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
    title.textContent = 'Час і токени невідомі';
    details.textContent = 'Повідомлення без збереженої статистики.';
    return info;
  }
  const time = node('time', clock.format(m.time));
  time.dateTime = new Date(m.time).toISOString();
  time.title = full.format(m.time);
  title.append(time);
  details.append(node('div', full.format(m.time) + ' · Символів ' + number.format(m.content.length)));
  if (m.role === 'user') {
    title.append(' · ' + (m.command ? 'Локальна команда' : '≈' + number.format(estimate(m.content)) + ' ток.'));
    if (m.files) title.append(' · Файлів ' + m.files);
    if (!m.command) details.append(node('small', 'Оцінка тексту повідомлення. Увесь вхід моделі враховано раз у статистиці відповіді.'));
  } else {
    const calls = m.usage ?? m.archivedUsage ?? [];
    const models = [...new Set(calls.map(r => r.model))];
    const result = calls.length ? join([models.join(', '), breakdown(totals(calls))]) :
      m.usage || m.archivedUsage ? 'Локально · без моделі' : 'Токени невідомі';
    title.append(' · ' + join([result, seconds(m.elapsed), m.interrupted && 'Перервано']));
    for (const r of calls) {
      const account = accounts.find(a => a.id === r.accountId);
      const origin = account ? alias(account) : r.provider ? service(r) + ' · колишній профіль' : 'Архів';
      details.append(node('strong', join([origin, r.model, seconds(r.elapsed), !r.complete && 'Неповна відповідь'])));
      details.append(node('div', breakdown(totals([r]))));
      details.append(node('small', join([
        r.estimated.length === 2 ? 'Оцінка за довжиною тексту' : r.estimated.length ? 'Дані сервісу й оцінка ≈' : 'Дані сервісу',
        r.written != null && 'Записано в кеш ' + number.format(r.written),
        r.reasoning != null && 'З них на міркування ' + number.format(r.reasoning),
      ])));
    }
    if (calls.length) details.append(node('small', 'Кеш входить у вхід. Риска означає, що сервіс не передав даних.'));
  }
  return info;
}

function windowName(w, key) {
  const mins = w.windowDurationMins;
  if (!mins) return key === 'primary' ? 'Основне вікно' : 'Додаткове вікно';
  if (mins === 10080) return 'Тиждень';
  if (mins % 1440 === 0) return mins / 1440 + ' дн.';
  return mins % 60 ? mins + ' хв' : mins / 60 + ' год';
}
function used(w) {
  return Number.isFinite(w.usedPercent) ? number.format(w.usedPercent) + '%' : '—';
}
const windows = item => ['primary','secondary'].filter(k => item?.[k]).map(k => ({
  ...item[k], name:windowName(item[k], k),
}));
function subscription(box, state, refresh, label) {
  const row = node('div', null, 'row');
  const button = node('button', state.checking ? 'Перевіряю…' : 'Оновити', 'push');
  button.disabled = state.checking;
  button.onclick = refresh;
  row.append(node('strong', 'ChatGPT · '+label), button);
  box.append(row);
  const status = state.status;
  if (state.error) box.append(node('small', state.error));
  if (!status) return;
  const access = status.login !== 'chatgpt' ? 'Немає входу через ChatGPT' :
    status.ordinaryUsageAllowed === false ? 'Запити заблоковано' :
    status.ordinaryUsageAllowed ? 'Запити дозволені' : 'Доступ не підтверджено';
  box.append(node('small', join([access, 'Перевірено ' + full.format(state.at)])));
  let any = false;
  for (const item of [status, ...(status.additional ?? [])]) {
    for (const w of windows(item)) {
      any = true;
      const reset = w.resetsAt * 1000;
      const label = join([item.name ?? 'Codex', w.name, 'Використано ' + used(w)]);
      box.append(node('div', label, 'quota-label'));
      if (Number.isFinite(w.usedPercent)) {
        const bar = node('progress');
        bar.max = 100;
        bar.value = w.usedPercent;
        bar.setAttribute('aria-label', label);
        box.append(bar);
      }
      if (reset > 0 && reset < 8640000000000000) box.append(node('small', 'Оновлення ' + full.format(reset)));
    }
  }
  if (!any) box.append(node('small', 'Сервіс не передав вікон квоти.'));
}

const apiFields = {requests:'Запити',tokens:'Токени','input-tokens':'Вхід','output-tokens':'Вихід'};
function accountDetails(a, records, limits) {
  const section = node('details', null, 'usage-account');
  const heading = node('summary', join([alias(a), a.enabled === false && 'вимкнено']));
  heading.append(node('small', records.length ? breakdown(totals(records)) : 'Без запитів · ' + a.model));
  section.append(heading);
  if (a.provider === 'codex') {
    section.append(node('small', 'Профіль CLI · '+(a.cliProfile||'типовий вхід')));
  } else if (limits?.api.length) {
    section.append(node('strong', 'Залишок за лімітами API · ' + full.format(limits.at)));
    for (const l of limits.api) section.append(node('small', join([
      apiFields[l.field], number.format(l.remaining) + ' з ' + number.format(l.limit), l.reset && 'Оновлення ' + l.reset,
    ])));
  } else {
    const local = ['local-hf','browser','ollama'].includes(a.provider);
    section.append(node('small', local ? 'Локально без підписки' : 'Немає даних про ліміти API.'));
  }
  const byModel = new Map();
  for (const r of records) {
    if (!byModel.has(r.model)) byModel.set(r.model, []);
    byModel.get(r.model).push(r);
  }
  for (const [model, calls] of byModel) {
    section.append(node('strong', model + ' · Запитів ' + calls.length), table(calls));
  }
  return section;
}

export function initUsage(chats, current, route) {
  const open = $('usageOpen'), dialog = $('usageDialog'), body = $('usageBody');
  const sessions = new Map(), rates = new Map();
  const connected = () => {
    const list = new Map();
    for (const a of route.accounts()) {
      if (!a.enabled || a.provider !== 'codex') continue;
      const key = a.cliProfile || '';
      if (!sessions.has(key)) sessions.set(key, {});
      if (!list.has(key)) list.set(key, {key, label:a.label, state:sessions.get(key)});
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
    const summary = subscriptions.map(({label,state}) => label+' · '+(windows(state.status).map(w => w.name + ' ' + used(w)).join(' · ')||'ліміти')).join(' | ');
    open.replaceChildren(node('span', breakdown(t, true), 'usage-wide'),
      node('span', '↓' + value(t,'input',compact) + ' ↑' + value(t,'output',compact) + ' К ' + value(t,'cached',compact), 'usage-narrow'));
    if (summary) open.append(node('small', 'Codex · ' + summary));
    open.title = join(['Використання токенів у збережених чатах', breakdown(t), summary && 'Використано ' + summary]);
    open.setAttribute('aria-label', open.title);
    if (!dialog.open) return;
    const expanded = new Set(Array.from(body.querySelectorAll('details[open]'), el => el.dataset.id));
    body.replaceChildren(node('strong','Усі збережені чати · Запитів ' + records.length), table(records));
    if (active.length) body.append(node('small', 'Цей чат · ' + breakdown(totals(active))));
    body.append(node('p', 'Кеш уже входить у вхід. ≈ позначає оцінку за довжиною тексту, ≥ — відому частину кешу, риска — відсутність даних. Команди, імпортовані повідомлення та повідомлення без статистики не враховано.'));
    for(const entry of subscriptions)subscription(body,entry.state,()=>refresh(entry),entry.label);
    body.append(node('h3', 'Акаунти й моделі'));
    const groups = new Map(route.accounts().map(a => [a.id,{a, records:[]}]));
    for (const r of records) {
      if (!groups.has(r.accountId)) groups.set(r.accountId, {a:{provider:r.provider, label:'Колишній профіль'}, records:[]});
      groups.get(r.accountId).records.push(r);
    }
    for (const [id, group] of groups) {
      const el = accountDetails(group.a, group.records, rates.get(id));
      el.dataset.id = id;
      el.open = expanded.has(id);
      body.append(el);
    }
  }
  async function refresh({key, state:codex}) {
    if (codex.checking) return;
    if (location.hostname !== '127.0.0.1' || location.protocol !== 'http:') {
      codex.error = 'Для перевірки підписки запустіть mygent codex на комп’ютері.';
      return draw();
    }
    codex.error = '';
    codex.checking = true;
    draw();
    try {
      if (key&&!/^[a-zA-Z0-9_-]{1,40}$/.test(key)) throw Error();
      const response = await fetch('/bridge/status'+(key?'/'+key:''), {
        method:'POST', headers:{'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},
        body:'{}', redirect:'error', credentials:'omit', cache:'no-store', signal:AbortSignal.timeout(15000),
      });
      if (response.status === 409) {
        codex.error = 'Codex зайнятий. Оновіть дані після відповіді.';
        return;
      }
      const status = response.ok && (await response.json()).result;
      if (!status?.login) throw Error();
      codex.status = status;
      codex.at = Date.now();
    } catch {
      codex.error = 'Не вдалося оновити ліміти. Перевірте запуск mygent codex і вхід у CLI.';
    } finally {
      codex.checking = false;
      draw();
    }
  }
  function onLimits(id, {codex:status, api}) {
    const account=route.accounts().find(a=>a.id===id);
    if (status && account) {
      const profile=connected().find(item=>item.key===(account.cliProfile||''));
      if(profile) Object.assign(profile.state, {status,at:Date.now(),error:''});
    }
    if (api) rates.set(id, {api,at:Date.now()});
  }
  open.onclick = () => {
    dialog.showModal();
    draw();
    for(const entry of connected())refresh(entry);
  };
  window.addEventListener('mygent:accounts-changed', draw);
  draw();
  return {draw, onLimits};
}
