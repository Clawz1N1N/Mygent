import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
import {serve} from '../tools/subscriptions.mjs';
import {loginCodex} from '../tools/codex.mjs';

test('Codex login requires same-origin, explicit empty body and fixed CLI arguments', async t => {
  const login = t.mock.fn(async () => ({login:'chatgpt'}));
  const server = await serve({port:0,login});
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (origin, body) => fetch(base + '/bridge/login', {method:'POST',body,headers:{
    Origin:origin,'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'}});
  assert.equal((await post('https://other.test','{}')).status,403);
  assert.equal((await post(base,'{"args":["bad"]}')).status,400);
  assert.deepEqual(await (await post(base,'{}')).json(),{result:{login:'chatgpt'}});
  assert.equal(login.mock.callCount(),1);
  await assert.rejects(loginCodex({launch:(_,args,options)=>{
    assert.deepEqual(args,['login']);
    assert.equal(options.shell,false);
    assert.equal(options.stdio,'ignore');
    const child = new EventEmitter();
    queueMicrotask(() => child.emit('exit',1));
    return child;
  }}), /login failed/);
});

test('settings tabs, PKCE, model import, memory-only keys, effort control and explicit Codex login', {
  skip: !process.env.CHROMIUM_PATH,
}, async t => {
  const server = await serve({port:0,login:async () => ({login:'chatgpt'}),invoke:async({listModels})=>{assert.ok(listModels);return {models:['known-model']}}});
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  t.after(() => browser.close());
  const page = await browser.newPage({serviceWorkers:'block'});
  page.setDefaultTimeout(7000);
  let challenge, exchanges = 0;
  const errors = [];
  page.on('pageerror',e => errors.push(e.message));
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === base) {
      if (url.pathname === '/app.js') return route.fulfill({contentType:'text/javascript',body:
        "import {initAccounts} from './accounts.js';window.profiles=initAccounts(null,state=>window.saved=structuredClone(state));"});
      if (url.pathname === '/workspace.js') return route.fulfill({contentType:'text/javascript',body:''});
      return route.continue();
    }
    if (url.origin !== 'https://openrouter.ai') return route.abort();
    if (url.pathname === '/auth') {
      const callback = new URL(url.searchParams.get('callback_url'));
      assert.equal(callback.origin,base);
      assert.equal(url.searchParams.get('code_challenge_method'),'S256');
      challenge = url.searchParams.get('code_challenge');
      callback.searchParams.set('code','one-time-code');
      return route.fulfill({contentType:'text/html', body:'<a href="'+callback.href+'">Approve</a>'});
    }
    const headers = {'Access-Control-Allow-Origin':base};
    if (url.pathname === '/api/v1/auth/keys') {
      exchanges++;
      const {code,code_verifier} = req.postDataJSON();
      assert.equal(code,'one-time-code');
      assert.equal(createHash('sha256').update(code_verifier).digest('base64url'),challenge);
      return route.fulfill({headers,json:{key:'memory-only-key'}});
    }
    if (url.pathname === '/api/v1/models') {
      assert.equal(req.headers().authorization,'Bearer memory-only-key');
      return route.fulfill({headers,json:{data:[{id:'demo/first',reasoning_efforts:['low','high']},{id:'demo/second'}]}});
    }
    return route.abort();
  });
  await page.goto(base);
  assert.equal(await page.evaluate(() => window.profiles().length),0);
  await page.click('#models');
  await page.click('[data-page=general]');
  await page.locator('[data-screen=general]').waitFor();
  await page.click('[data-page=models]');
  await page.click('#add');
  assert.equal(await page.inputValue('#modelName'),'');
  await page.click('#edit [data-close]');
  await page.click('[data-tab=oauth]');
  await page.click('#openRouterLogin');
  await page.getByText('Approve').click();
  await page.click('#fetchModels');
  await page.getByText('Select all',{exact:true}).click();
  await page.click('#addCheckedModels');
  await page.locator('#accounts strong').first().waitFor();
  assert.equal(await page.locator('#accounts strong').count(),2);
  assert.equal(page.url(),base+'/');
  assert.equal(exchanges,1);
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify([window.saved,sessionStorage,localStorage])), /memory-only-key|one-time-code/);
  await page.click('#settings [data-close]');
  assert.deepEqual(await page.locator('#effort option').allTextContents(),['Auto','low','high']);
  await page.selectOption('#effort','high');
  assert.equal(await page.evaluate(() => window.profiles()[0].reasoning),'high');
  await page.click('#models');
  await page.click('#codexLogin');
  await page.locator('#accounts strong').filter({hasText:'ChatGPT'}).waitFor();
  assert.equal(await page.evaluate(() => window.profiles()[0].provider),'codex');
  assert.deepEqual(errors,[]);
});
