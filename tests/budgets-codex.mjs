import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {BridgeError, bridgeFailure, codex} from '../tools/codex.mjs';
import {serve} from '../tools/subscriptions.mjs';
import {generate} from '../apps/web/providers.js';
import {budgetSnapshot, saveBudget} from '../apps/web/budgets-ledger.js';

function fixture(limits, calls) {
  const child = Object.assign(new EventEmitter(), {
    stdin:new PassThrough(), stdout:new PassThrough(), kill() {this.stdout.end();},
  });
  child.stdin.on('data', chunk => {
    const {id, method} = JSON.parse(chunk);
    calls.push(method);
    if (!id) return;
    const result = {
      initialize:{},
      'account/read':{account:{type:'chatgpt', email:'hidden@test.invalid'}},
      'account/rateLimits/read':limits,
    }[method];
    child.stdout.write(JSON.stringify({id,result}) + '\n');
  });
  return child;
}

test('Codex loopback sends sanitized quota windows only after a confirmed preflight rejection', async t => {
  const calls = [];
  const primary = {usedPercent:100, resetsAt:1800000060};
  const limits = {ordinaryUsageAllowed:false, accountId:'hidden', rateLimits:{
    primary:{...primary, hidden:'secret'}, secondary:{usedPercent:3},
  }};
  const app = await serve({port:0, invoke:({prompt}) => codex({prompt, launch:() => fixture(limits,calls)})});
  t.after(() => app.close());
  const origin = 'http://127.0.0.1:' + app.address().port;
  async function post() {
    const response = await fetch(origin + '/bridge/codex', {
      method:'POST', headers:{Origin:origin,'X-Mygent-Client':'desktop-v1','Content-Type':'application/json'},
      body:JSON.stringify([{role:'user',content:'hidden'}]),
    });
    return response.json();
  }
  const body = await post();
  assert.equal(body.exhausted, true);
  assert.deepEqual(body.status.primary, primary);
  assert.doesNotMatch(JSON.stringify(body), /hidden|secret/);
  for (const ordinary of [null, undefined]) {
    limits.ordinaryUsageAllowed = ordinary;
    const denied = await post();
    assert.equal(denied.exhausted, false);
    assert.equal(denied.status, undefined);
  }
  limits.ordinaryUsageAllowed = false;
  limits.rateLimits.spendControlReached = true;
  assert.equal((await post()).exhausted, false);
  assert.ok(!calls.includes('thread/start'));
  assert.equal(bridgeFailure(new BridgeError('Помилка перевірки. Перевірте квоту підписки')).exhausted, false);
  assert.equal(bridgeFailure(Error('secret')).exhausted, false);
});

test('Codex waits for the last known exhausted window and never retries unknown availability', async t => {
  const now = 1800000000000;
  t.mock.timers.enable({apis:['Date','setTimeout'], now});
  globalThis.location = new URL('http://127.0.0.1:19999');
  t.after(() => {delete globalThis.location;});
  const account = {id:'cli', provider:'codex'};
  const messages = [{role:'user',content:'test'}];
  const status = {ordinaryUsageAllowed:false, primary:{usedPercent:100,resetsAt:1800000030},
    secondary:{usedPercent:100,resetsAt:1800000060}};
  await saveBudget({scope:'all', minutes:1, tokens:0, requests:0, waitMinutes:1,
    revision:(await budgetSnapshot()).revision});
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({result:'ready'}));
  fetch.mock.mockImplementationOnce(async () => Response.json({error:'quota',exhausted:true,status}));
  const limits = [], choices = [];
  const args = {accounts:[account], messages,
    onLimits: (_, data) => limits.push(data),
    onRecovery: info => {choices.push(info);},
    onStatus: s => {if (s.includes('Paused')) queueMicrotask(() => t.mock.timers.tick(60000));}};
  assert.equal((await generate(args)).text, 'ready');
  assert.deepEqual(limits, [{codex:status}]);
  assert.equal(choices[0].waitMs, 60000);
  assert.equal(fetch.mock.callCount(), 2);
  status.ordinaryUsageAllowed = null;
  fetch.mock.mockImplementationOnce(async () => Response.json({error:'unknown',exhausted:true,status}));
  await assert.rejects(generate({...args, accounts:[account,{...account,id:'other',fallback:true}]}), /unknown/);
  assert.equal(choices.length, 1);
  assert.equal(fetch.mock.callCount(), 3);
});
