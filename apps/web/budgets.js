import {$, node, button} from './ui.js';
import {presets} from './providers.js';
import {periods, scopes, budgetSnapshot, saveBudget} from './budgets-ledger.js';

const format = n => n.toLocaleString('en-US');
const reset = until => until ? 'Resets ' + new Date(until).toLocaleString('en-US') : 'Starts on first request';

function field(label, control) {
  const wrapper = node('label', label);
  wrapper.append(control);
  return wrapper;
}
function counter(id) {
  return Object.assign(node('input'), {
    id, type: 'number', min: '0', max: '1000000000000', step: '1', placeholder: 'Unlimited',
  });
}

export function initBudgets(route) {
  const dialog = node('dialog');
  dialog.id = 'budgetsDialog';
  dialog.setAttribute('aria-labelledby', 'budgetsHeading');
  const heading = node('div', null, 'row');
  const title = node('h2', 'Request and token limits');
  title.id = 'budgetsHeading';
  const close = button('x', 'Close', () => dialog.close());
  close.classList.add('push');
  heading.append(title, close);
  const form = node('form');
  const scope = node('select'), period = node('select'), wait = node('select');
  scope.id = 'budgetScope';
  period.id = 'budgetPeriod';
  wait.id = 'budgetWait';
  for (const [value, label] of periods) period.add(new Option(label, value));
  for (let i = 0; i <= 5; i++) {
    wait.add(new Option(i ? 'Wait up to ' + i + ' min, then use a fallback' : 'Use a fallback immediately', i));
  }
  const requests = counter('budgetRequests'), tokens = counter('budgetTokens');
  const caps = node('div', null, 'budget-caps');
  caps.append(field('Requests', requests), field('Input + output tokens', tokens));
  const save = node('button', 'Save', 'primary');
  const notice = node('small');
  notice.setAttribute('role', 'status');
  const summary = node('div', null, 'budget-summary');
  form.append(field('Apply to', scope), field('Window from the first request', period), caps,
    node('small', 'Leave a field blank or enter zero to remove its limit. Token counts are estimated until a response arrives.'),
    field('When the reset time is known · all profiles', wait),
    node('small', 'Approved reserves are tried after the short wait. If all are limited, Mygent pauses until the earliest known quota reset. Keep this client open.'),
    save);
  dialog.append(heading, form, notice, summary);
  document.body.append(dialog);

  let state;
  const labels = new Map();
  function loadFields() {
    const rule = state.rules.find(r => r.scope === scope.value && r.minutes === Number(period.value));
    requests.value = rule?.requests || '';
    tokens.value = rule?.tokens || '';
    notice.textContent = '';
  }
  scope.onchange = period.onchange = loadFields;
  function draw() {
    summary.replaceChildren();
    const rules = state.rules;
    if (!rules.length && !state.pauses.length) {
      summary.append(node('small', 'No limits set on this device.'));
      return;
    }
    summary.append(node('strong', 'This device · all tabs'));
    for (const r of rules) {
      const edit = node('button');
      const counts = [];
      if (r.requests) counts.push('Requests ' + format(r.calls) + ' / ' + format(r.requests));
      if (r.tokens) counts.push('Tokens ' + format(r.spent) + ' / ' + format(r.tokens));
      edit.append(node('strong', labels.get(r.scope) + ' · ' + periods.get(r.minutes)),
        node('span', counts.join(' · ')), node('small', reset(r.until)));
      edit.onclick = () => {
        scope.value = r.scope;
        period.value = String(r.minutes);
        loadFields();
        requests.focus();
      };
      summary.append(edit);
    }
    for (const p of state.pauses) {
      const account = labels.get(scopes({id: p.id})[3]) ?? 'Account';
      summary.append(node('small', account + ' · API pause · ' + reset(p.until)));
    }
  }
  async function open(preferred) {
    summary.replaceChildren();
    form.hidden = true;
    notice.textContent = 'Loading…';
    dialog.showModal();
    try {
      state = await budgetSnapshot();
      labels.clear();
      labels.set('all', 'All requests');
      for (const {id, provider, model, modelLabel, label} of route.profiles()) {
        const name = presets.find(p => p.id === provider)?.label ?? provider;
        const [, group, variant, account] = scopes({id, provider, model});
        labels.set(group, 'Provider · ' + name);
        labels.set(variant, 'Model · ' + name + ' / ' + (modelLabel || model));
        labels.set(account, 'Account · ' + label);
      }
      for (const {scope: key} of state.rules) {
        if (!labels.has(key)) labels.set(key, 'Inactive profile · ' + key);
      }
      scope.replaceChildren();
      for (const [key, name] of labels) scope.add(new Option(name, key));
      if(labels.has(preferred))scope.value=preferred;
      period.value = '1';
      wait.value = String(state.waitMinutes);
      form.hidden = false;
      loadFields();
      draw();
    } catch {
      notice.textContent = 'Could not open limits. Check access to IndexedDB.';
    }
  }
  form.onsubmit = async event => {
    event.preventDefault();
    save.disabled = true;
    try {
      state = await saveBudget({scope: scope.value, minutes: Number(period.value),
        requests: Number(requests.value), tokens: Number(tokens.value),
        waitMinutes: Number(wait.value), revision: state.revision});
      loadFields();
      draw();
      window.dispatchEvent(new Event('mygent:limits'));
      notice.textContent = 'Limits saved.';
    } catch (error) {
      notice.textContent = error instanceof DOMException ? 'Could not save limits.' : error.message;
    } finally {
      save.disabled = false;
    }
  };
  window.addEventListener('mygent:edit-limit',e=>open(e.detail));
  const clock=$('budgetClock')
  if(clock){
    let data,active=false
    const waits=new Map()
    const remain=ms=>{
      const sec=Math.ceil(ms/1000)
      return [Math.floor(sec/3600),Math.floor(sec%3600/60),sec%60].map(n=>String(n).padStart(2,'0')).join(':')
    }
    function tick(){
      const now=Date.now()
      const details=[]
      for(const [key,value] of waits)if(value.until>now)details.push(value.label+' · '+remain(value.until-now))
      const profiles=route.profiles()
      for(const r of data?.rules||[]){
        const account=profiles.find(a=>scopes(a).includes(r.scope))
        if(r.scope!=='all'&&!account)continue
        const used=r.until>now
        const units=[r.requests&&(used?r.calls:0)+'/'+r.requests+' req',r.tokens&&(used?r.spent:0)+'/'+r.tokens+' tok'].filter(Boolean)
        details.push((r.scope==='all'?'All':account.label)+' · '+periods.get(r.minutes)+' · '+units.join(' · ')+(used?' · '+remain(r.until-now):''))
      }
      clock.hidden=!details.length
      clock.textContent=details.join('   |   ')
      clock.title=details.join('\n')
      clock.dataset.paused=String(!!waits.size)
      if(!clock.hidden)$('providerStrip').hidden=false
    }
    async function read(){
      if(active)return
      active=true
      try{data=await budgetSnapshot();tick()}catch{}finally{active=false}
    }
    clock.onclick=()=>open()
    window.addEventListener('mygent:pause',e=>{
      const {id,until,label}=e.detail
      if(until)waits.set(id,{until,label});else waits.delete(id)
      tick()
    })
    for(const event of ['mygent:limits','mygent:turn-complete','mygent:accounts-changed','focus'])window.addEventListener(event,read)
    setInterval(()=>{if(!document.hidden&&(waits.size||data?.rules.length))tick()},1000)
    read()
  }
  for (const target of [$('add'), $('usageBody')]) {
    const entry = node('button', 'Request and token limits', 'budget-open');
    entry.onclick = open;
    if (target.id === 'add') target.after(entry);
    else target.before(entry);
  }
}
