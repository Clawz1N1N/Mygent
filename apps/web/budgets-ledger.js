// One small record and one read/write transaction per decision. In particular,
// never yield between reading the remaining allowance and reserving a request.
export const periods = new Map([
  [1/60, '1 second'], [1/6, '10 seconds'], [1, '1 minute'], [5, '5 minutes'], [60, '1 hour'], [300, '5 hours'],
  [1440, '1 day'], [10080, '1 week'], [43200, '30 days'],
]);
export const scopes = ({provider, model, id}) => [
  'all', JSON.stringify(['provider', provider]), JSON.stringify(['model', provider, model]),
  JSON.stringify(['account', id]),
];

const empty = () => ({rules: [], pauses: [], waitMinutes: 1, revision: 0});
let connection;
function database() {
  if (!connection) {
    connection = new Promise((resolve, reject) => {
      const request = indexedDB.open('mygent.budgets', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('ledger');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); connection = undefined; };
        db.onclose = () => { connection = undefined; };
        resolve(db);
      };
    }).catch(error => { connection = undefined; throw error; });
  }
  return connection;
}

// The standalone Node provider adapter has no browser settings or IndexedDB.
const transient = typeof window === 'undefined' && typeof indexedDB === 'undefined'
  ? {...empty(), waitMinutes: 0} : null;
async function transaction(change) {
  const update = state => {
    const now = Date.now();
    state.pauses = state.pauses.filter(p => p.until > now);
    for (const rule of state.rules) {
      if (rule.until <= now) Object.assign(rule, {until: 0, calls: 0, spent: 0});
    }
    return change(state, now);
  };
  if (transient) return structuredClone(update(transient));
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('ledger', 'readwrite');
    const store = tx.objectStore('ledger');
    const request = store.get('state');
    let result, failure;
    request.onsuccess = () => {
      try {
        const state = request.result ?? empty();
        result = update(state);
        store.put(state, 'state');
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure ?? tx.error);
  });
}

export const budgetSnapshot = () => transaction(state => state);

export function saveBudget({scope, minutes, requests, tokens, waitMinutes, revision}) {
  if (typeof scope !== 'string' || !periods.has(minutes) || !Number.isInteger(waitMinutes)
      || waitMinutes < 0 || waitMinutes > 5
      || ![requests, tokens].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 1e12)) {
    throw Error('Check your limits.');
  }
  return transaction(state => {
    if (revision !== state.revision) throw Error('Another tab changed the limits. Reopen settings.');
    const rule = state.rules.find(r => r.scope === scope && r.minutes === minutes);
    if (!requests && !tokens) state.rules = state.rules.filter(r => r !== rule);
    else if (rule) Object.assign(rule, {requests, tokens});
    else state.rules.push({scope, minutes, requests, tokens, until: 0, calls: 0, spent: 0});
    state.waitMinutes = waitMinutes;
    state.revision++;
    return state;
  });
}

export function reserveBudget(account, input, maxOutput) {
  const keys = scopes(account), id = account.id;
  return transaction((state, now) => {
    const waitMs = state.waitMinutes * 60000;
    const pause = state.pauses.find(p => p.id === id);
    const rules = state.rules.filter(r => keys.includes(r.scope));
    let until = pause?.until ?? 0;
    let output = maxOutput;
    for (const r of rules) {
      if (r.tokens && input >= r.tokens) return {blocked: 'budget', oversized: true, waitMs};
      if ((r.requests && r.calls >= r.requests) || (r.tokens && r.tokens - r.spent <= input)) {
        until = Math.max(until, r.until);
      }
      if (r.tokens) output = Math.min(output ?? 4096, r.tokens - r.spent - input);
    }
    if (until) return {blocked: pause?.category ?? 'budget', until, waitMs};
    const reserved = input + (output ?? 0);
    const windows = rules.map(r => {
      if (!r.until) r.until = now + Math.round(r.minutes * 60000);
      r.calls++;
      r.spent += reserved;
      return {scope: r.scope, minutes: r.minutes, until: r.until};
    });
    return {id, windows, reserved, output, waitMs};
  });
}

// An uncertain POST retains its reservation. A definite rejection still counts
// as a request. A late completion must never debit a newer window.
export async function settleBudget(ticket, tokens, until, category) {
  if (!ticket.windows.length && !until) return;
  await transaction((state, now) => {
    if (tokens !== undefined) {
      for (const window of ticket.windows) {
        const rule = state.rules.find(r => r.scope === window.scope
          && r.minutes === window.minutes && r.until === window.until);
        if (rule) rule.spent = Math.max(0, rule.spent - ticket.reserved + tokens);
      }
    }
    if (until > now) {
      const existing = state.pauses.find(p => p.id === ticket.id);
      if (!existing) state.pauses.push({id: ticket.id, until, category});
      else if (until > existing.until) Object.assign(existing, {until, category});
    }
  });
}

// Retry-After may be seconds or an HTTP date. Quota reset headers vary between
// providers: ISO date, epoch seconds, or a duration such as "1m2.5s".
export function resetTime(headers, limits, now = Date.now(), limited = false) {
  const retry = headers.get('retry-after')?.trim();
  const ms = headers.get('retry-after-ms');
  const times = [];
  if (retry) times.push(/^\d+(\.\d+)?$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry));
  if (/^\d+$/.test(ms)) times.push(now + Number(ms));
  const counters = [...limits];
  if (limited) {
    // CORS can expose a reset without the accompanying limit/remaining pair.
    const seconds = headers.get('ratelimit-reset');
    if (/^\d{1,9}$/.test(seconds)) times.push(now + Number(seconds) * 1000);
    for (const name of ['x-ratelimit-reset', 'x-ratelimit-reset-requests', 'x-ratelimit-reset-tokens',
      'anthropic-ratelimit-requests-reset', 'anthropic-ratelimit-tokens-reset']) {
      const reset = headers.get(name);
      if (reset && reset.length <= 40 && !limits.some(l => l.reset === reset)) {
        counters.push({remaining:0, reset});
      }
    }
  }
  for (const {remaining, reset} of counters) {
    if (remaining || !reset) continue;
    if (/^\d{10}$/.test(reset)) times.push(Number(reset) * 1000);
    else if (/^\d{13}$/.test(reset)) times.push(Number(reset));
    else if (/^\d{4}-\d{2}-\d{2}T/.test(reset)) times.push(Date.parse(reset));
    else if (/^(?:\d+(?:\.\d+)?(?:ms|[dhms]))+$/.test(reset)) {
      let duration = 0;
      for (const [, value, unit] of reset.matchAll(/([\d.]+)(ms|[dhms])/g)) {
        duration += Number(value) * {d: 86400000, h: 3600000, m: 60000, s: 1000, ms: 1}[unit];
      }
      times.push(now + duration);
    }
  }
  return Math.max(0, ...times.filter(t => t > now && t < 8640000000000000).map(Math.ceil));
}
