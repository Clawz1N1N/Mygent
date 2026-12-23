import {existsSync, readdirSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { codex, bridgeFailure } from '../tools/codex.mjs';

function fixture({ pages, login = 'chatgpt', email='secret', allowed = true, error, ask, idle, supportedReasoningEfforts } = {}) {
  const calls = [];
  const child = new EventEmitter();
  const launch = (_file, args, options) => {
    assert.equal(options.shell, false);
    assert.notEqual(options.cwd, process.cwd());
    assert.deepEqual(readdirSync(options.cwd), []);
    assert.ok(args.includes('project_doc_max_bytes=0'));
    assert.deepEqual(args.slice(0, 2), ['app-server', '--stdio']);
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => { child.killed = true; child.stdout.end(); };
    const send = msg => child.stdout.write(JSON.stringify(msg) + '\n');
    child.stdin.on('data', chunk => {
      const msg = JSON.parse(chunk);
      if (msg.method === 'thread/start') {
        assert.equal(msg.params.cwd, options.cwd);
        assert.match(msg.params.baseInstructions, /Mygent/);
      }
      calls.push(msg);
      if (idle || !msg.method || msg.method === 'initialized') return;
      const id = msg.id;
      if (msg.method === error) return send({ id, error: { message: 'secret' } });
      const result = {
        'initialize': {},
        'account/read': { account: login ? { type: login, email } : null },
        'model/list': pages ? pages(msg.params.cursor) : msg.params.cursor
          ? {data:[{id:'other'},{id:'model-test'},{id:'unsafe name'}]}
          : {data:[{model:'model-test',id:'old',internal:'secret',supportedReasoningEfforts},{id:'hidden',hidden:true}],nextCursor:'cursor'},
        'account/rateLimits/read': {
          ordinaryUsageAllowed: allowed,
          rateLimits: { primary: { usedPercent: 14 } }, accountId: 'secret',
        },
        'thread/start': { thread: { id: 't' } },
        'turn/start': { turn: { id: 'a' } },
      }[msg.method];
      send({ id, result });
      if (msg.method === 'turn/start') {
        if (ask) return send({ id: 31, method: 'item/commandExecution/requestApproval', params: {} });
        for (const [turnId, phase, text] of [
          ['a', 'commentary', 'private'], ['a', 'final_answer', 'Готово'], ['b', 'final_answer', 'wrong'],
        ]) send({ method: 'item/completed', params: {
          threadId: 't', turnId, item: { type: 'agentMessage', text, phase },
        } });
        send({ method: 'turn/completed', params: { threadId: 't', turn: { id: 'a', status: 'completed' } } });
      }
    });
    return child;
  };
  return { launch, calls, child };
}

test('Codex status returns a sanitized quota summary without starting a thread', async () => {
  const mock = fixture();
  assert.deepEqual(await codex(mock), {
    login: 'chatgpt', ordinaryUsageAllowed: true, primary: { usedPercent: 14 },
  });
  assert.deepEqual(mock.calls.map(m => m.method),
    ['initialize', 'initialized', 'account/read', 'account/rateLimits/read']);
  assert.equal(mock.child.killed, true);
});

test('Codex returns only matching completed text in read-only mode', async () => {
  const mock = fixture();
  const prompt = 'Привіт\n"текст"';
  assert.equal(await codex({ launch: mock.launch, prompt }), 'Готово');
  assert.equal(existsSync(mock.calls.find(c=>c.method==='thread/start').params.cwd),false);
  assert.equal(mock.calls.at(-2).params.sandbox, 'read-only');
  assert.equal(mock.calls.at(-2).params.ephemeral, true);
  assert.equal(mock.calls.at(-1).params.input[0].text, prompt);
  assert.equal(mock.child.killed, true);
});

test('Only explicit Codex status requests can include a valid account label', async () => {
  const email='person+work@example.org'
  const status=await codex({...fixture({email}),includeIdentity:true})
  assert.equal(status.displayName,email)
  const partial=await codex({...fixture({email,error:'account/rateLimits/read'}),includeIdentity:true})
  assert.equal(partial.displayName,email)
  assert.equal(partial.ordinaryUsageAllowed,null)
  assert.equal(partial.quotaUnavailable,true)
  assert.equal((await codex(fixture({email}))).displayName,undefined)
  for(const invalid of ['person@example.org\nprivate','credential','person@exam\u202eple.org']){
    assert.equal((await codex({...fixture({email:invalid}),includeIdentity:true})).displayName,undefined)
  }
  const chat=fixture({email})
  let details
  await codex({...chat,prompt:'hello',includeIdentity:true,onDetails:value=>{details=value}})
  assert.ok(details.status)
  assert.ok(!JSON.stringify([details,chat.calls]).includes(email))
  await assert.rejects(codex({...fixture({email,allowed:false}),prompt:'hello',includeIdentity:true}),
    err=>err.exhausted&&!JSON.stringify(err.status).includes(email))
});

test('Codex stops before prompt if login or included quota is not confirmed', async () => {
  for (const options of [{ login: null }, { login: 'apiKey' }, { allowed: false },
    { allowed: null }, { error: 'account/rateLimits/read' }]) {
    const mock = fixture(options);
    await assert.rejects(codex({ launch: mock.launch, prompt: 'sensitive' }),
      err => !err.message.includes('secret'));
    assert.doesNotMatch(JSON.stringify(mock.calls), /sensitive|thread\/start/);
    assert.equal(mock.child.killed, true);
  }
});

test('Codex refuses server requests and bounds stalled sessions', async () => {
  const mock = fixture({ ask: true });
  await assert.rejects(codex({ launch: mock.launch, prompt: 'тест' }), /дозволи/);
  assert.equal(mock.calls.at(-1).error.code, -32601);
  const stalled = fixture({ idle: true });
  await assert.rejects(codex({ launch: stalled.launch, timeout: 20 }), /не відповідає/);
  assert.equal(stalled.child.killed, true);
});

test('Codex model discovery follows cursors without creating threads or returning private rows',async()=>{
  const mock=fixture();
  assert.deepEqual(await codex({...mock,listModels:true}),{models:['model-test','other']});
  assert.deepEqual(mock.calls.map(m=>m.method),['initialize','initialized','account/read','model/list','model/list']);
  assert.equal(mock.calls.at(-1).params.cursor,'cursor');
  await assert.rejects(codex({...fixture({login:null}),listModels:true}),/Sign in/);
});

test('A locked Codex profile reports a safe recovery code without logging paths',async()=>{
  const {bridgeFailure}=await import('../tools/codex.mjs')
  await assert.rejects(codex({launch:()=>{
    const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),kill(){}})
    queueMicrotask(()=>{
      child.stderr.write('unpublished private path (os er')
      child.stderr.end('ror 5)')
      child.stdout.end()
    })
    return child
  }}),error=>{
    const report=bridgeFailure(error)
    assert.equal(report.code,'profile-access')
    assert.doesNotMatch(JSON.stringify(report),/unpublished|private path/)
    return true
  })
})

test('Codex catalog exposes only explicit identity and supported efforts, turn/start honors the chosen effort', async () => {
  const email='demo@example.org'
  const mock=fixture({email,supportedReasoningEfforts:[{reasoningEffort:'low'},{reasoningEffort:'xhigh'},{reasoningEffort:'bogus'}]})
  assert.deepEqual(await codex({...mock,listModels:true,includeIdentity:true}),{
    displayName:email,models:['model-test','other'],efforts:{'model-test':['low','xhigh']}
  })
  const chat=fixture({email})
  await codex({...chat,prompt:'ok',selection:'model-test',effort:'xhigh'})
  assert.equal(chat.calls.at(-1).params.effort,'xhigh')
  assert.equal(chat.calls.at(-2).params.model,'model-test')
})

test('Codex replaces the base prompt with Mygent instructions once',async()=>{
  const mock=fixture()
  const system='Mygent. Synthetic role marker ABC-128.'
  await codex({launch:mock.launch,system,prompt:'User request'})
  const start=mock.calls.find(m=>m.method==='thread/start').params
  assert.equal(start.baseInstructions,system)
  assert.equal(start.ephemeral,true)
  assert.equal(start.sandbox,'read-only')
  assert.equal(JSON.stringify(mock.calls).split('ABC-128').length,2)
})

test('Model discovery uses the cursor and response budget, rejecting cycles without a page-count cutoff',async()=>{
  const pages=cursor=>{
    const p=Number(cursor||0)
    return {data:Array.from({length:25},(_,i)=>({id:'item-'+(25*p+i)})),nextCursor:p===23?null:String(p+1)}
  }
  const catalog=await codex({...fixture({pages}),listModels:true})
  assert.equal(catalog.models.at(-1),'item-599')
  const loop=fixture({pages:()=>({data:[],nextCursor:'again'})})
  await assert.rejects(codex({...loop,listModels:true}),/Incomplete model list/)
})

test('Temporary directory denial is distinct from provider login and never leaks a path',()=>{
  const report=bridgeFailure(Object.assign(new Error('private path'),{syscall:'mkdtemp',code:'EPERM'}))
  assert.equal(report.code,'temporary-directory')
  assert.equal(report.exhausted,false)
  assert.doesNotMatch(JSON.stringify(report),/private path/)
})

test('Codex receives image data as a distinct vision input without workspace tools',async()=>{
  const mock=fixture()
  const frame='data:image/jpeg;base64,/9j/AP/Z'
  await codex({launch:mock.launch,prompt:'window task',system:'Mygent: propose a plan',frame})
  const thread=mock.calls.find(c=>c.method==='thread/start').params
  assert.equal(thread.baseInstructions,'Mygent: propose a plan')
  assert.equal(thread.sandbox,'read-only')
  assert.deepEqual(mock.calls.at(-1).params.input,[{type:'text',text:'window task',text_elements:[]},{type:'image',url:frame}])
})
