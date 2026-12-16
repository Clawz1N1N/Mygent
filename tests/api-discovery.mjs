import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {fileURLToPath} from 'node:url';
import {fetchModels, modelMetadata} from '../apps/web/api-discovery.js';
import {generate} from '../apps/web/providers.js';

test('paginated Gemini lists keep credentials in headers, ignore duplicates and unsupported endpoints', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url);
    assert.equal(options.headers['x-goog-api-key'], 'secret');
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    const model = {name:'models/alpha',inputTokenLimit:4096,outputTokenLimit:128,thinking:true};
    return Response.json(calls.length === 1 ? {models:[model,{name:'models/embed',supportedGenerationMethods:['embedContent']}],
      nextPageToken:'next',next:'https://untrusted.test'} : {models:[model,{name:'models/beta'}]});
  });
  const account = {provider:'google', key:'secret'};
  const rows = await fetchModels(account);
  assert.deepEqual(rows.map(r => r.model), ['alpha','beta']);
  assert.equal(rows[0].maxInput, 4096);
  assert.equal(rows[0].maxOutput, 128);
  assert.equal(rows[0].supportsReasoning, true);
  await assert.rejects(fetchModels({...account,baseUrl:'https://untrusted.test'}));
  await assert.rejects(fetchModels({provider:'custom',key:'secret',baseUrl:'http://untrusted.test'}));
  assert.deepEqual(calls, ['https://generativelanguage.googleapis.com/v1beta/models',
    'https://generativelanguage.googleapis.com/v1beta/models?pageToken=next']);
});

test('model metadata follows native fields, missing values remain unspecified', () => {
  assert.deepEqual(modelMetadata({architecture:{input_modalities:['text','image','video','audio']},
    context_length:1000,top_provider:{max_completion_tokens:64},supported_parameters:['reasoning']}), {
    reasoning:'auto',reasoningLevels:[],supportsReasoning:true,
    modalities:['text','image','video','audio'],maxInput:1000,maxOutput:64,
  });
  const claude = modelMetadata({capabilities:{image_input:{supported:true},effort:{max:{supported:true}}}});
  assert.deepEqual(claude.modalities, ['text','image']);
  assert.deepEqual(claude.reasoningLevels, ['max']);
  assert.equal(claude.maxOutput, 0);
  assert.deepEqual(modelMetadata({}).modalities, []);
});

test('same-key reserves must use a different approved model, and request options reflect manual choices', async t => {
  const calls = [];
  const first = {id:'1', provider:'openai', key:'secret', model:'a', fallback:true, reasoning:'low', maxOutput:24};
  const messages = [{role:'user',content:'abcd'}];
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    calls.push(JSON.parse(options.body));
    if (calls.length === 1) return new Response('', {status:429});
    return Response.json({choices:[{message:{content:'ok'}}]});
  });
  const accounts = [first,{...first,id:'2'},{...first,id:'3',model:'b',fallback:false},
    {...first,id:'4',model:'c',reasoning:'off'}];
  assert.equal((await generate({accounts,messages})).accountId, '4');
  assert.deepEqual(calls.map(c => [c.model,c.reasoning_effort,c.max_completion_tokens]), [['a','low',24],['c','none',24]]);
  await assert.rejects(generate({accounts:[{...first,maxInput:1}],messages}), /input limit/);
  await assert.rejects(generate({accounts:[{...first,modalities:['text']}],messages,image:'data:image/png;base64,aaaa'}), /image input/);
  assert.equal(calls.length, 2);
});

const executablePath = process.env.CHROMIUM_PATH;
test('Fetch models supports bulk selection, independent manual overrides and per-account editing', {skip:!executablePath}, async () => {
  const browser = await chromium.launch({executablePath});
  try {
    const page = await browser.newPage({viewport:{width:360,height:760}});
    page.setDefaultTimeout(10000);
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'http://127.0.0.1:19998') return route.abort();
      if (url.pathname === '/') return route.fulfill({contentType:'text/html', body:
        '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css">' +
        '<link rel="stylesheet" href="/api-discovery.css"><dialog id="edit"><form id="account">' +
        '<select id="provider"><option>custom</option></select><input id="base" value="http://127.0.0.1:19998/v1">' +
        '<input id="nickname" value="Demo"><label id="keyLabel"><input id="secret" value="secret"></label>' +
        '<input type="checkbox" checked id="enabled"><input type="checkbox" id="fallback"></form></dialog>'});
      if (url.pathname === '/v1/models') {
        assert.equal(route.request().headers().authorization, 'Bearer secret');
        return route.fulfill({json:{data:[{id:'one',max_input_tokens:777},{id:'two'},{id:'<img onload=evil>'}]}});
      }
      if (/^\/(?:api-discovery|providers|usage|budgets-ledger|media-input|subscription-link)\.js$|^\/(?:style|api-discovery)\.css$/.test(url.pathname)) {
        return route.fulfill({path:fileURLToPath(new URL('../apps/web' + url.pathname, import.meta.url))});
      }
      return route.abort();
    });
    await page.goto('http://127.0.0.1:19998/');
    await page.evaluate(async () => {
      const api = await import('./api-discovery.js');
      api.attachDiscovery({addModels:async models => {window.models = models;}});
      document.querySelector('#edit').showModal();
    });
    await page.click('#fetchModels');
    await page.getByText('Select all', {exact:true}).click();
    assert.equal(await page.locator('.api-list :checked').count(), 2);
    await page.getByText('Deselect all', {exact:true}).click();
    assert.equal(await page.locator('.api-list :checked').count(), 0);
    await page.getByText('Select all', {exact:true}).click();
    await page.locator('.api-list button').first().click();
    assert.equal(await page.inputValue('#discoveredMaxInput'), '777');
    await page.fill('#discoveredMaxOutput','123');
    await page.selectOption('#discoveredReasoning','xhigh');
    await page.check('#apiDiscovery [value=image]');
    assert.equal(await page.locator('#apiDiscovery').evaluate(el => el.scrollWidth <= el.clientWidth), true);
    await page.click('#addCheckedModels');
    const models = await page.evaluate(() => window.models);
    assert.deepEqual(models.map(m => [m.model,m.modalities,m.maxOutput,m.reasoning]),
      [['one',['text','image'],123,'xhigh'],['two',[],0,'auto']]);
    assert.equal(models[0].fallback,false);
    const settings = await page.evaluate(async () => {
      const api = await import('./api-discovery.js');
      api.populateCapabilities(window.models[0]);
      return api.readCapabilities();
    });
    assert.equal(settings.maxInput,777);
    assert.equal(settings.reasoning,'xhigh');
  } finally {await browser.close();}
});
