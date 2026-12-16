import test from 'node:test';
import assert from 'node:assert/strict';
import {generate} from '../apps/web/providers.js';
import {budgetSnapshot, saveBudget, scopes, resetTime, reserveBudget, settleBudget} from '../apps/web/budgets-ledger.js';

const profile = (id, model = 'alpha', provider = 'openai') =>
  ({id, model, provider, key: 'hidden-' + id, enabled: true, fallback: true});
const messages = [{role: 'user', content: 'abc'}];
const run = (accounts, options) => generate({accounts, messages, ...options});
const answer = () => Response.json({choices:[{message:{content:'ok'}}],
  usage:{prompt_tokens:2, completion_tokens:3}});
async function configure(scope, options = {}) {
  return saveBudget({scope, revision: (await budgetSnapshot()).revision,
    requests:0, tokens:0, minutes:1, waitMinutes:0, ...options});
}

test('model and provider caps apply across profiles, reservations reconcile actual usage', async t => {
  const first = profile('a'), second = profile('b'), other = profile('c', 'beta');
  const reserve = profile('d', 'gamma', 'groq');
  const [, provider, model] = scopes(first);
  await configure(provider, {requests:2});
  await configure(model, {tokens:6});
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (_, {body}) => {
    calls.push(JSON.parse(body));
    return answer();
  });
  assert.equal((await run([first])).accountId, 'a');
  assert.equal(calls[0].max_completion_tokens, 5);
  assert.equal((await run([second, other])).accountId, 'c');
  assert.equal((await run([first, other, reserve])).accountId, 'd');
  assert.deepEqual(calls.map(c => c.model), ['alpha', 'beta', 'gamma']);
  const snapshot = await budgetSnapshot();
  assert.deepEqual(snapshot.rules.map(r => [r.calls, r.spent]), [[2, 10], [1, 5]]);
  assert.doesNotMatch(JSON.stringify(snapshot), /hidden-|abc|prompt/);
  await configure(provider);
  await configure(model);
});

test('global rule and account cap are atomic, oversized input never waits, stale edits fail', async t => {
  const first = profile('e'), second = profile('f');
  const [global,,, account] = scopes(first);
  const {revision} = await configure(global, {requests:1, waitMinutes:5});
  await configure(account, {tokens:1, waitMinutes:5});
  await assert.rejects(saveBudget({scope: global, revision, requests:1, tokens:0, minutes:1, waitMinutes:1}), /Another tab/);
  const fetch = t.mock.method(globalThis, 'fetch', answer);
  const choices = [];
  assert.equal((await run([first, second], {onRecovery: info => {choices.push(info);}})).accountId, 'f');
  assert.equal(choices[0].canWait, false);
  assert.equal(choices[0].category, 'budget');
  assert.equal((await reserveBudget(first, 0)).blocked, 'budget');
  assert.equal((await budgetSnapshot()).rules[1].calls, 0);
  assert.equal(fetch.mock.callCount(), 1);
  await configure(global);
  await configure(account);
});

test('one bounded pause for a new local window, stale completions leave the new counters intact', async t => {
  const a = profile('local-window');
  const key = scopes(a)[3];
  t.mock.timers.enable({apis:['Date','setTimeout'], now: 1800000000000});
  await configure(key, {requests:1, waitMinutes:1});
  const old = await reserveBudget(a, 10);
  const fetch = t.mock.method(globalThis, 'fetch', answer);
  const result = await run([a], {onStatus: s => {
    if (s.includes('Paused')) queueMicrotask(() => t.mock.timers.tick(60000));
  }});
  assert.equal(result.text, 'ok');
  await settleBudget(old, 99);
  const rule = (await budgetSnapshot()).rules[0];
  assert.equal(rule.calls, 1);
  assert.equal(rule.spent, 5);
  assert.equal(fetch.mock.callCount(), 1);
  await configure(key);
});

test('HTTP 429 retries once after Retry-After, then selects only the approved reserve', async t => {
  t.mock.timers.enable({apis:['Date','setTimeout'], now: 1800000000000});
  await configure('all', {waitMinutes:3});
  const calls = [], decisions = [], limits = [], usage = [];
  t.mock.method(globalThis, 'fetch', async (_, {body}) => {
    calls.push(JSON.parse(body).model);
    return calls.length < 3 ? new Response('', {status:429, headers:{'retry-after':'180'}}) : answer();
  });
  const result = await run([profile('retry'), {...profile('no', 'no'), fallback:false}, profile('yes', 'ok')], {
    onRecovery: info => {decisions.push(info); return 'wait';},
    onStatus: s => {if (s.includes('Paused')) queueMicrotask(() => t.mock.timers.tick(180000));},
    onLimits: id => limits.push(id), onUsage: r => usage.push(r.accountId),
  });
  assert.equal(result.accountId, 'yes');
  assert.deepEqual(calls, ['alpha','alpha','ok']);
  assert.deepEqual(decisions.map(d => [d.category, d.canWait, d.canSwitch, d.waitMs]),
    [['rate-limit',true,true,180000], ['rate-limit',false,true,180000]]);
  assert.deepEqual(limits, ['retry','retry','yes']);
  assert.deepEqual(usage, ['yes']);
});

test('interrupting a pause cancels the timer, a long retry can switch or stop', async t => {
  await configure('all', {waitMinutes:1});
  const signal = new AbortController();
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    new Response('', {status:429, headers:{'retry-after':'30'}}));
  await assert.rejects(run([profile('cancel'), profile('alt')], {
    signal: signal.signal, onStatus: s => {if (s.includes('Paused')) queueMicrotask(() => signal.abort());},
  }), {name:'AbortError'});
  assert.equal(fetch.mock.callCount(), 1);
  fetch.mock.mockImplementationOnce(async () => new Response('', {status:503, headers:{'retry-after':'301'}}));
  const route = [profile('busy'), profile('alt')];
  await assert.rejects(run(route, {onRecovery: ({category, canWait}) => {
    assert.equal(category, 'provider');
    assert.equal(canWait, false);
    return 'stop';
  }}), /503/);
  fetch.mock.mockImplementationOnce(answer);
  assert.equal((await run(route, {onRecovery: () => 'switch'})).accountId, 'alt');
  assert.equal(fetch.mock.callCount(), 3);
});

test('ambiguous network failures keep the reservation and never invoke recovery', async t => {
  const a = profile('unknown');
  await configure(scopes(a)[3], {tokens:100});
  const fetch = t.mock.method(globalThis, 'fetch', async () => {throw Error('private');});
  const decide = t.mock.fn();
  await assert.rejects(run([a, profile('alt')], {onRecovery: decide}), /Request failed/);
  assert.equal(decide.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal((await budgetSnapshot()).rules[0].spent, 100);
});

test('quota headers support CORS-visible durations, HTTP dates, ISO dates and epochs', () => {
  const now = 1800000000000;
  const at = now + 62000;
  for (const reset of ['1m2s', '62000ms', '62.0s', new Date(at).toISOString(), String(at / 1000), String(at)]) {
    assert.equal(resetTime(new Headers(), [{remaining:0, reset}], now), at);
  }
  assert.equal(resetTime(new Headers({'retry-after':new Date(at).toUTCString()}), [], now), at);
  assert.equal(resetTime(new Headers({'retry-after-ms':'62000'}), [], now), at);
  assert.equal(resetTime(new Headers({'x-ratelimit-reset-requests':'1m2s'}), [], now, true), at);
  assert.equal(resetTime(new Headers({'ratelimit-reset':'62'}), [], now, true), at);
  assert.equal(resetTime(new Headers(), [{remaining:1,reset:'1h'}, {remaining:0,reset:'NaN'}], now), 0);
});

test('after all routes exhaust local caps, resume on the earliest reset with the same request',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1900000000000})
  const a=profile('short','a','groq'),b=profile('long','b','groq')
  await configure(scopes(a)[3],{minutes:1/60,requests:1})
  await configure(scopes(b)[3],{minutes:1/6,requests:1})
  const fetch=t.mock.method(globalThis,'fetch',async()=>answer())
  await run([a]);await run([b])
  const events=[]
  globalThis.window=new EventTarget()
  t.after(()=>{delete globalThis.window})
  window.addEventListener('mygent:pause',e=>events.push(e.detail.until))
  const result=await run([a,b],{signal:new AbortController().signal,onStatus:s=>{
    if(s.includes('Paused'))queueMicrotask(()=>t.mock.timers.tick(1000))
  }})
  assert.equal(result.accountId,'short')
  assert.equal(fetch.mock.callCount(),3)
  assert.deepEqual(events,[1900000001000,0])
})
