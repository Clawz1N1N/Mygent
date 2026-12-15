import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {serve} from '../tools/subscriptions.mjs';
import {readMedia, validateMedia, isMedia} from '../apps/web/media-input.js';
import {generate} from '../apps/web/providers.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const wav = Buffer.from('RIFF1234WAVEfmt sample');
const mp4 = Buffer.from('0000ftypisom0000');
const files = [
  {name:'private.png', mimeType:'image/png', buffer:png},
  {name:'private.wav', mimeType:'audio/wav', buffer:wav},
  {name:'private.mp4', mimeType:'video/mp4', buffer:mp4},
];
const media = await Promise.all(files.map(({name,mimeType,buffer}) =>
  readMedia(new File([buffer], name, {type:mimeType}))));
const profile = (provider, id = provider) => ({id,provider,key:'test-' + id,model:'example',enabled:true,
  fallback:true,modalities:['text','audio','image','video']});
const messages = [{role:'user',content:'Previous text'},{role:'assistant',content:'Answer'},
  {role:'user',content:'Describe this'}];
const run = (accounts,options={}) => generate({accounts,messages,media,mediaConfirmed:true,...options});
const ok = () => Response.json({choices:[{message:{content:'answer'}}]});

test('detects media by extension, validates type, signature, length, count and total size', async () => {
  assert.equal(isMedia({name:'sample.WAV',type:''}),true);
  assert.equal(isMedia({name:'sample.txt',type:'text/plain'}),false);
  assert.equal(isMedia({name:'sample.ogg',type:'audio/ogg'}),true);
  await assert.rejects(readMedia(new File(['not an image'],'bad.png')),/header/);
  await assert.rejects(readMedia({name:'huge.jpg',size:4194305}),/4 MiB/);
  await assert.rejects(readMedia({name:'huge.mp4',size:8388609}),/8 MiB/);
  await assert.rejects(readMedia({name:'script.svg',type:'image/svg+xml',size:10}),/JPEG/);
  assert.throws(() => validateMedia(Array(7).fill(media[0])),/six/);
  assert.throws(() => validateMedia([...media,{...media[2],size:8388608}]),/8 MiB/);
  assert.throws(() => validateMedia([{...media[0],data:'https://untrusted.test/'}]),/Invalid inline/);
  assert.throws(() => validateMedia([{...media[0],kind:'audio'}]),/Invalid inline/);
  assert.equal(validateMedia(media),2560);
});

test('unconfirmed, incompatible and oversized media turns issue no request', async t => {
  const fetch = t.mock.method(globalThis,'fetch',ok);
  const account = profile('google');
  await assert.rejects(run([account], {mediaConfirmed:false}), /Confirm/);
  await assert.rejects(run([account], {image:'conflicting screen frame'}), /Confirm/);
  for (const invalid of [profile('anthropic'),profile('openai'),profile('browser'),profile('codex'),
    {...account,modalities:['image']},{...account,modalities:[]}]) {
    await assert.rejects(run([invalid,account]), /supporting all/);
  }
  await assert.rejects(run([{...account,maxInput:2560}]), /input limit/);
  assert.equal(fetch.mock.callCount(),0);
});

test('media stays on the last turn. Approved compatible fallbacks receive every byte and no filenames', async t => {
  const requests = [], stats = [], statuses = [];
  t.mock.method(globalThis,'fetch',async (url,options) => {
    assert.doesNotMatch(options.body + url, /private\.|test-google|test-openrouter/);
    requests.push([url,JSON.parse(options.body)]);
    return requests.length === 1 ? new Response('',{status:429}) : ok();
  });
  const accounts = [profile('google'),profile('anthropic'),{...profile('custom'),fallback:false},profile('openrouter')];
  const result = await run(accounts,{onUsage:r=>stats.push(r),onStatus:s=>statuses.push(s)});
  assert.equal(result.accountId,'openrouter');
  assert.equal(requests.length,2);
  assert.ok(statuses.some(s=>s.includes('Skipped')));
  const gemini = requests[0][1].contents;
  assert.deepEqual(gemini[0].parts,[{text:'Previous text'}]);
  assert.deepEqual(gemini.at(-1).parts.slice(1),media.map(({mime,data})=>({inlineData:{mimeType:mime,data}})));
  const chat = requests[1][1].messages;
  assert.equal(chat[0].content,'Previous text');
  assert.deepEqual(chat.at(-1).content,[
    {type:'text',text:'Describe this'},
    {type:'image_url',image_url:{url:'data:image/png;base64,'+png.toString('base64')}},
    {type:'input_audio',input_audio:{format:'wav',data:wav.toString('base64')}},
    {type:'video_url',video_url:{url:'data:video/mp4;base64,'+mp4.toString('base64')}},
  ]);
  assert.equal(stats[0].input,2560 + messages.reduce((sum,m)=>sum+Math.ceil(m.content.length/3),0));
  assert.equal(messages.at(-1).content,'Describe this');
});

test('Anthropic image blocks and OpenAI audio use provider formats, reported usage replaces the estimate', async t => {
  const bodies = [], stats = [];
  t.mock.method(globalThis,'fetch',async (_,options) => {
    bodies.push(JSON.parse(options.body));
    return Response.json({choices:[{message:{content:'reply'}}],usage:{input_tokens:123,output_tokens:3}});
  });
  await run([profile('anthropic')],{media:[media[0]],onUsage:r=>stats.push(r)});
  assert.deepEqual(bodies[0].messages.at(-1).content[1],{type:'image',source:{type:'base64',
    media_type:'image/png',data:png.toString('base64')}});
  await run([profile('openai')],{media:[media[1]],onUsage:r=>stats.push(r)});
  assert.equal(bodies[1].messages.at(-1).content[1].input_audio.format,'wav');
  assert.deepEqual(stats.map(r=>r.input),[123,123]);
});

test('chat requires confirmation, keeps media out of persisted history and excludes it from the next turn', {
  skip: !process.env.CHROMIUM_PATH,
}, async t => {
  const server = await serve({port:0, invoke:()=>{throw Error('CLI not expected');}});
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  t.after(() => browser.close());
  const page = await browser.newPage({serviceWorkers:'block'});
  page.setDefaultTimeout(10000);
  const requests = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    if (url.pathname === '/v1/chat/completions') {
      requests.push(route.request().postDataJSON());
      return route.fulfill({json:{choices:[{message:{content:'Done '+requests.length}}]}});
    }
    return route.request().method() === 'GET' ? route.continue() : route.abort();
  });
  await page.goto(base);
  await page.waitForFunction(()=>!!document.getElementById('composer').onsubmit);
  await page.click('#models');
  await page.click('#add');
  await page.selectOption('#provider','custom');
  await page.fill('#modelName','test-model');
  await page.fill('#base',base+'/v1');
  await page.click('#account .api-settings > summary');
  for (const type of ['image','audio','video']) await page.check('#account [value='+type+']');
  await page.click('#account .primary');
  await page.click('#settings [data-close]');
  await page.selectOption('#mode','chat');
  await page.setInputFiles('#file',files);
  await page.locator('#files button').last().waitFor();
  await page.fill('#prompt','Describe');
  const decisions = [];
  page.on('dialog', async d => {
    decisions.push(d.message());
    if (decisions.length===2) await d.accept();
    else await d.dismiss();
  });
  await Promise.all([page.waitForEvent('dialog'), page.click('#send')]);
  assert.equal(decisions.length,1);
  assert.match(decisions[0],/private\.mp4/);
  assert.equal(requests.length,0);
  assert.equal(await page.locator('#files button').count(),3);
  await page.click('#send');
  await page.locator('article.assistant').filter({hasText:'Done 1'}).waitFor();
  assert.equal(requests[0].messages.at(-1).content.length,4);
  await page.fill('#prompt','Continue');
  await page.click('#send');
  await page.locator('article.assistant').filter({hasText:'Done 2'}).waitFor();
  const stored = await page.evaluate(async () => {
    const {storage,transact} = await import('./store.js');
    return JSON.stringify(await transact(await storage(),s=>s.getAll(),'readonly'));
  });
  assert.doesNotMatch(stored+JSON.stringify(requests[1]),/private\.|iVBORw0KGgo|input_audio|video_url/);
  assert.equal(decisions.length,2);
  assert.deepEqual(errors,[]);
});
