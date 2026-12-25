import test from 'node:test';
import assert from 'node:assert/strict';
import { generate, presets, setPromptRefresh } from '../apps/web/providers.js';

const messages = [
  { role: 'system', content: 'мова' },
  { role: 'user', content: 'привіт', ignored: 'private' },
];
const account = (id, provider = 'openai', options = {}) =>
  ({ id, provider, key: 'secret-' + id, enabled: true, ...options });
const ok = () => Response.json({ choices: [{ message: { content: 'Текст' } }] });
const run = (accounts, extra) => generate({ accounts, messages, ...extra });

test('fallback sees the current host instead of stale tools and isolated workers keep their own instructions',async t=>{
  const signal=new AbortController().signal
  const observed=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    observed.push(JSON.parse(options.body).messages[0].content)
    return observed.length===1?new Response('',{status:503}):ok()
  })
  const accounts=[account('lead1'),account('lead2','openai',{fallback:true})]
  setPromptRefresh(signal,'original',async()=>observed.length?'offline':'online')
  const invoke=content=>generate({accounts,signal,messages:[{role:'system',content},messages[1]]})
  await invoke('original protocol')
  await invoke('worker')
  setPromptRefresh(signal)
  await invoke('original protocol')
  assert.deepEqual(observed,['online protocol','offline protocol','worker','original protocol'])
})

test('all network tests require an explicit mock', () => {
  assert.equal(new Set(presets.map(p => p.id)).size, presets.length);
  for (const id of ['openai', 'ollama', 'browser', 'deepseek', 'google', 'anthropic', 'custom']) {
    assert.ok(presets.find(p => p.id === id));
  }
});

test('429 selects only a separate enabled opted-in account and honors Retry-After', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(String(url), 'https://api.openai.com/v1/chat/completions');
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.body.includes('private'), false);
    calls.push(new Headers(options.headers).get('authorization'));
    return calls.length === 1 ? new Response('secret-first', {
      status: 429, headers: { 'retry-after': '60' },
    }) : ok();
  });
  const accounts = [
    account('first'), account('inactive', 'openai', { enabled: false, fallback: true }),
    account('unauthorized'), account('duplicate', 'openai', { key: 'secret-first', fallback: true }),
    account('second', 'openai', { fallback: true }),
  ];
  const statuses = [];
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await run(accounts, { onStatus: msg => statuses.push(msg) }),
      { accountId: 'second', text: 'Текст' });
  }
  assert.deepEqual(calls, ['Bearer secret-first', 'Bearer secret-second', 'Bearer secret-second']);
  assert.doesNotMatch(statuses.join(' '), /secret/);
});

test('temporary overload can fall back across providers to local Ollama', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).includes('deepseek')) return new Response('', { status: 503 });
    assert.equal(String(url), 'http://127.0.0.1:11434/v1/chat/completions');
    assert.ok(!new Headers(options.headers).has('authorization'));
    return ok();
  });
  const result = await run([account('d', 'deepseek'), account('local', 'ollama', { fallback: true })]);
  assert.equal(result.accountId, 'local');
  assert.equal(mock.mock.callCount(), 2);
});

test('no retries on denial, malformed responses, ambiguous fetch errors or unapproved accounts', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => { throw Error('secret'); });
  const accounts = [account('a'), account('b', 'google', { fallback: true })];
  for (const status of [400, 401, 403, 404, 200, 0, 429]) {
    mock.mock.resetCalls();
    if (status) mock.mock.mockImplementationOnce(async () => new Response('secret', { status }));
    await assert.rejects(run(status === 429 ? [accounts[0], account('b')] : accounts),
      err => !err.message.includes('secret'));
    assert.equal(mock.mock.callCount(), 1);
  }
});

test('configuration errors and abort are handled without any external requests', async t => {
  const mock = t.mock.method(globalThis, 'fetch', ok);
  for (const a of [
    account('a', 'openai', { enabled: false }), account('b', 'openai', { key: '' }),
    account('c', 'openai', { baseUrl: 'https://example.com/v1' }), account('d', 'bogus'),
    ...['http://example.com', 'https://token@localhost', 'https://example.com?k=secret',
      'file:///tmp'].map(baseUrl => account('e', 'custom', { baseUrl })),
  ]) await assert.rejects(run([a]));
  await assert.rejects(run([account('a')], { signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(mock.mock.callCount(), 0);
});

function events(data) {
  const bytes = new TextEncoder().encode(data);
  return new Response(new ReadableStream({ start(c) {
    for (const b of bytes) c.enqueue(Uint8Array.of(b));
    c.close();
  } }), { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
}

test('custom OpenAI-compatible stream handles split UTF-8 and CRLF boundaries', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(String(url), 'https://example.test/v1/chat/completions');
    return events(':ping\r\n\r\ndata: {"choices":[{"delta":{"content":"Ї"}}]}\r\n\r\n' +
      'data: {"choices":[{"delta":{"content":"жак"}}]}\n\ndata: [DONE]\n\n');
  });
  const chunks = [];
  const result = await run([account('x', 'custom', { baseUrl: 'https://example.test/v1/' })],
    { onToken: txt => chunks.push(txt) });
  assert.equal(result.text, 'Їжак');
  assert.deepEqual(chunks, ['Ї', 'жак']);
});

test('no fallback after partial output or interrupted stream', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () =>
    events('data: {"choices":[{"delta":{"content":"A"}}]}\n\ndata: {"error":{"code":429}}\n\n'));
  const accounts = [account('part'), account('alt', 'groq', { fallback: true })];
  await assert.rejects(run(accounts));
  mock.mock.mockImplementationOnce(async () => events('data: {"choices":[{"delta":{"content":"A"}}]}\n\n'));
  await assert.rejects(run(accounts));
  assert.equal(mock.mock.callCount(), 2);
});

test('native Gemini and Anthropic requests keep keys out of URLs and bodies', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const headers = new Headers(options.headers);
    const body = JSON.parse(options.body);
    assert.doesNotMatch(String(url) + options.body, /secret/);
    if (String(url).includes('googleapis')) {
      assert.equal(headers.get('x-goog-api-key'), 'secret-g');
      assert.equal(body.systemInstruction.parts[0].text, 'мова');
      assert.equal(body.contents[0].parts[0].text, 'привіт');
      return events('data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"private"},{"text":"G"}]},"finishReason":"STOP"}]}\n\n');
    }
    assert.equal(headers.get('x-api-key'), 'secret-h');
    assert.equal(body.system, 'мова');
    assert.equal(body.messages.length, 1);
    return events('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"H"}}\n\ndata: {"type":"message_stop"}\n\n');
  });
  assert.equal((await run([account('g', 'google')])).text, 'G');
  assert.equal((await run([account('h', 'anthropic')])).text, 'H');
});

test('browser AI runs locally and releases its session', async t => {
  const original = globalThis.LanguageModel;
  t.after(() => {
    if (original) globalThis.LanguageModel = original;
    else delete globalThis.LanguageModel;
  });
  const fetch = t.mock.method(globalThis, 'fetch', ok);
  const destroy = t.mock.fn();
  globalThis.LanguageModel = {
    availability: async () => 'available',
    async create({ initialPrompts }) {
      assert.deepEqual(initialPrompts, [messages[0]]);
      return { destroy, async *promptStreaming(input) { yield input; yield '!'; } };
    },
  };
  assert.equal((await run([account('b', 'browser')])).text, 'привіт!');
  assert.equal(destroy.mock.callCount(), 1);
  globalThis.LanguageModel.availability = async () => 'downloadable';
  await assert.rejects(run([account('b', 'browser')]));
  assert.equal(fetch.mock.callCount(), 0);
});

test('interactive 503s suspend on a clock, hand back, and never poll exhausted credit',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1800000000000})
  const recovery=new Map(),signal=new AbortController().signal
  const calls=[],pauses=[]
  t.mock.method(globalThis,'fetch',async (_,{body})=>{
    const {model}=JSON.parse(body)
    calls.push([model,Date.now()])
    if(model==='paid')return new Response('',{status:402})
    return calls.length<=6?new Response('',{status:503}):ok()
  })
  const accounts=[account('paid','openai',{model:'paid'}),account('standby','openai',{model:'standby',fallback:true})]
  const waits=[5,10,15,30,30]
  const onStatus=s=>{
    if(!s.includes('Paused'))return
    const ms=waits[pauses.length]*60000
    assert.ok(ms)
    pauses.push(ms)
    queueMicrotask(()=>t.mock.timers.tick(ms))
  }
  const result=await run(accounts,{recovery,signal,onStatus})
  assert.equal(result.accountId,'standby')
  assert.deepEqual(calls.map(([model])=>model),['paid',...Array(6).fill('standby')])
  assert.deepEqual(calls.slice(2).map(([,at],i)=>at-calls[i+1][1]),pauses)
  assert.equal((await run(accounts,{recovery,signal})).accountId,'standby')
  assert.equal(calls.filter(([id])=>id==='paid').length,1)
})
test('interactive preflight skips failed lead until recovered, cancel never retries',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1800000000000})
  const recovery=new Map(),controller=new AbortController(),signal=controller.signal
  const calls=[]
  t.mock.method(globalThis,'fetch',async (_,{body})=>{
    const {model}=JSON.parse(body)
    calls.push(model)
    return calls.length===1||calls.length===5?new Response('',{status:502}):ok()
  })
  const accounts=[account('one','openai',{model:'one'}),account('two','openai',{model:'two',fallback:true})]
  await run(accounts,{signal,recovery})
  await run(accounts,{signal,recovery})
  t.mock.timers.tick(300000)
  await run(accounts,{signal,recovery})
  await assert.rejects(run(accounts.slice(0,1),{signal,recovery,onStatus:s=>{if(s.includes('Paused'))controller.abort()}}),{name:'AbortError'})
  assert.deepEqual(calls,['one','two','two','one','one'])
})
