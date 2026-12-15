import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {generate} from '../apps/web/providers.js';
import {team, agent} from '../apps/web/workflow.js';
import {snapshot, restore} from '../apps/web/store.js';
import {totals, readLimits} from '../apps/web/usage.js';
import {codex} from '../tools/codex.mjs';

const messages = [{role:'system', content:'abc'}, {role:'user', content:'123456'}];
const profile = (provider,id=provider) => ({provider,id,enabled:true,label:'nickname',key:'private-key-' + id});
const stream = (...events) => new Response(events.map(event=>'data: '+JSON.stringify(event)+'\n\n').join('')+'data: [DONE]\n\n',
  {headers:{'content-type':'text/event-stream'}});
const answer = content => ({choices:[{message:{content}}]});
const completion = {prompt_tokens:20,completion_tokens:8,prompt_tokens_details:{cached_tokens:11}};

test('OpenAI usage-only frame replaces snapshots and ignores unrelated fields', async t => {
  t.mock.method(globalThis,'fetch',async (_,options)=>{
    assert.equal(JSON.parse(options.body).stream_options.include_usage,true);
    return stream({...answer('OK'),model:'gpt-test', usage:{prompt_tokens:20}},
      {choices:[], usage:{...completion, private:'sensitive'}});
  });
  const calls=[];
  await generate({accounts:[profile('openai')],messages,onUsage:r=>calls.push(r)});
  assert.equal(calls[0].model,'gpt-test');
  assert.doesNotMatch(JSON.stringify(calls),/sensitive|private-key|nickname|123456/);
  assert.deepEqual(totals(calls),{input:20,output:8,cached:11,estimated:{input:0,output:0},unknownCache:0});
});

test('Claude combines cache reads, writes and base input once. Gemini includes thoughts in output', async t => {
  const mock=t.mock.method(globalThis,'fetch',async()=>stream(
    {type:'message_start',message:{usage:{input_tokens:4,cache_read_input_tokens:6,cache_creation_input_tokens:5,output_tokens:1}}},
    {delta:{type:'text_delta',text:'OK'}},{type:'message_delta',usage:{output_tokens:3}},{type:'message_stop'}));
  const calls=[];
  const run=provider=>generate({accounts:[profile(provider)],messages,onUsage:r=>calls.push(r)});
  await run('anthropic');
  mock.mock.mockImplementationOnce(async()=>Response.json({candidates:[{content:{parts:[{text:'OK'}]}}],
    usageMetadata:{promptTokenCount:100,candidatesTokenCount:4,cachedContentTokenCount:70,thoughtsTokenCount:9}}));
  await run('google');
  assert.deepEqual(calls.map(r=>[r.input,r.output,r.cached]),[[15,3,6],[100,13,70]]);
  assert.equal(calls[0].written,5);
  assert.equal(calls[1].reasoning,9);
});

test('Fallback counts only actual responses. Estimates and unavailable cache stay separate', async t=>{
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json(answer('abc')));
  mock.mock.mockImplementationOnce(async()=>new Response('',{status:429}));
  const calls=[];
  await generate({accounts:[profile('openai'),{...profile('groq'),fallback:true}],messages,onUsage:r=>calls.push(r)});
  assert.deepEqual(calls.map(c=>c.accountId),['groq']);
  assert.deepEqual(totals(calls),{input:0,output:0,cached:0,unknownCache:1,estimated:{input:3,output:1}});
  mock.mock.mockImplementationOnce(async()=>stream(answer('partial'),{error:{code:429}}));
  await assert.rejects(generate({accounts:[profile('openai')],messages,onUsage:r=>calls.push(r)}));
  assert.equal(calls[1].complete,false);
});

test('Team and agent steps retain individual usage, without leaking usage to prompts', async t=>{
  const replies=['A','B','{"tool":"read","query":"input"}','{"answer":"ok"}'];
  t.mock.method(globalThis,'fetch',async(_,options)=>{
    assert.doesNotMatch(options.body,/prompt_tokens|accountId/);
    return Response.json({...answer(replies.shift()),usage:completion});
  });
  const records=[];
  const args={accounts:[profile('openai','a'),profile('groq','b')],messages,files:[{name:'input',text:'fixture'}],
    onStage(){},onStatus(){},onUsage:r=>records.push(r)};
  await team(args);
  await agent(args);
  assert.deepEqual(records.map(r=>r.accountId),['a','b','a','a']);
  assert.equal(totals(records).input,80);
  assert.equal(totals(records).cached,44);
  const archive=snapshot([{title:'Чат',updated:2,messages:[{
    role:'assistant',content:'ok',time:42,elapsed:13,usage:records,
  }]}]);
  assert.doesNotMatch(JSON.stringify(archive),/accountId|model|provider|nickname|private-key/);
  const message=restore(archive)[0].messages[0];
  assert.equal(message.time,42);
  assert.equal(message.usage,undefined);
  assert.deepEqual(totals(message.archivedUsage),totals(records));
});

test('Read only rate counters and reset times from response headers',()=>{
  const limits=readLimits(new Headers({'x-ratelimit-remaining-tokens':'50','x-ratelimit-limit-tokens':'100',
    'x-ratelimit-reset-tokens':'4m0s','anthropic-ratelimit-requests-limit':'7','anthropic-ratelimit-requests-remaining':'0',
    'anthropic-ratelimit-requests-reset':'sensitive','authorization':'sensitive'}));
  assert.deepEqual(limits,[{field:'requests',remaining:0,limit:7,reset:undefined},{field:'tokens',remaining:50,limit:100,reset:'4m0s'}]);
});

test('Codex publishes all quota windows and matching ephemeral token counters without auth data',async()=>{
  function launch() {
    const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),kill(){this.stdout.end()}});
    const send=data=>child.stdout.write(JSON.stringify(data)+'\n');
    child.stdin.on('data',chunk=>{
      const {id,method}=JSON.parse(chunk);
      if(!id)return;
      const result={
        initialize:{},
        'account/read':{account:{type:'chatgpt',email:'private@example.org'}},
        'account/rateLimits/read':{ordinaryUsageAllowed:true,rateLimitsByLimitId:{
          codex:{primary:{usedPercent:74,windowDurationMins:300},secondary:{usedPercent:55,windowDurationMins:10080}},
          other:{primary:{usedPercent:12,secret:'private'}}}},
        'thread/start':{thread:{id:'t'},model:'gpt-fixture'},
        'turn/start':{turn:{id:'ok'}},
      }[method];
      send({id,result});
      if(method!=='turn/start')return;
      for(const turnId of ['ok','wrong'])send({method:'thread/tokenUsage/updated',params:{threadId:'t',turnId,
        tokenUsage:{total:{inputTokens:turnId==='ok'?26:90,cachedInputTokens:11,outputTokens:5,secret:'private'}}}});
      send({method:'item/completed',params:{threadId:'t',turnId:'ok',item:{type:'agentMessage',text:'answer'}}});
      send({method:'turn/completed',params:{threadId:'t',turn:{id:'ok',status:'completed'}}});
    });
    return child;
  }
  let data;
  await codex({prompt:'private',launch,onDetails:d=>{data=d}});
  assert.equal(data.status.primary.usedPercent,74);
  assert.equal(data.status.secondary.windowDurationMins,10080);
  assert.equal(data.status.additional[0].primary.usedPercent,12);
  assert.equal(data.usage.input_tokens,26);
  assert.equal(data.usage.input_tokens_details.cached_tokens,11);
  assert.doesNotMatch(JSON.stringify(data),/private|secret/);
});
