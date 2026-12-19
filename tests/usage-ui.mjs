import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import test from 'node:test';

const base=process.env.MYGENT_TEST_URL;
test('Usage dialog, subscription windows, private archive metadata, local model picker', {skip:!base||new URL(base).hostname!=='127.0.0.1'},async()=>{
  const url=new URL(base);
  assert.equal(url.hostname,'127.0.0.1');
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    const page=await browser.newPage({serviceWorkers:'block'});
    const errors=[], calls=[];
    page.setDefaultTimeout(5000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',d=>d.accept());
    await page.route('**/*',route=>{
      const req=route.request(), path=new URL(req.url());
      if(path.origin!==url.origin)return route.abort();
      if(path.pathname.startsWith('/bridge/')){
        calls.push(path.pathname);
        assert.equal(req.method(),'POST');
        assert.equal(req.headers()['x-mygent-client'],'desktop-v1');
        if(path.pathname==='/bridge/status') {
          assert.equal(req.postData(),'{}');
          return route.fulfill({json:{result:{login:'chatgpt',ordinaryUsageAllowed:true,
            primary:{usedPercent:74,windowDurationMins:300},secondary:{usedPercent:55,windowDurationMins:10080},
            additional:[{name:'special',primary:{usedPercent:12,windowDurationMins:60}}]}}});
        }
        return route.fulfill({json:{result:'Відповідь',model:'codex-fixture',
          usage:{input_tokens:83,output_tokens:31,input_tokens_details:{cached_tokens:40}}}});
      }
      if(path.pathname.endsWith('/engine.js'))return route.fulfill({contentType:'text/javascript',body:
        'export async function localModels(){return [{id:"gguf:fixture",label:"Тест GGUF"}]}' +
        'export async function localGenerate({onToken}){onToken("Локально");return "Локально"}'});
      return route.continue();
    });
    await page.goto(url.href);
    await page.waitForFunction(()=>!!document.querySelector('#models').onclick);
    await page.evaluate(()=>window.addEventListener('mygent:turn-complete',e=>window.sent=e.detail.chat));
    await page.click('#models');
    await page.click('#add');
    await page.selectOption('#provider','codex');
    await page.fill('#nickname','Nickname 123');
    await page.click('#account .primary');
    await page.click('#settings [data-close]');
    const chip=page.locator('.providerChip[data-provider=codex]');
    await chip.filter({hasText:'5h 26% · Week 45% left'}).waitFor();
    await chip.hover();
    assert.match(await page.innerText('#providerDetails'),/Nickname 123[\s\S]*Requests permitted/);
    await page.keyboard.press('Escape');
    await page.fill('#prompt','Привіт');
    await page.click('#send');
    await page.waitForSelector('.assistant .turn-info');
    assert.match(await page.innerText('.assistant summary'),/codex-fixture.*Input 83.*Output 31.*Cache 40/i);
    assert.match(await page.innerText('.user summary'),/\d+:\d+.*≈/);
    const archive=await page.evaluate(()=>window.sent);
    assert.equal(archive.messages[1].archivedUsage[0].cached,40);
    assert.doesNotMatch(JSON.stringify(archive),/Nickname|codex-fixture|accountId/);
    await page.click('#usageOpen');
    await page.waitForSelector('#usageBody progress');
    assert.equal(await page.locator('#usageBody progress').count(),3);
    assert.match(await page.innerText('#usageOpen'),/5 hr 26%.*Week 45%/);
    assert.equal(await page.locator('.usage-column').count(),7);
    assert.match(await page.innerText('.usage-chart output'),/114 tokens/);
    await page.locator('#usageBody summary').filter({hasText:'Nickname 123'}).click();
    await page.locator('#usageBody strong').filter({hasText:'codex-fixture'}).waitFor();
    await page.setViewportSize({width:360,height:700});
    assert.ok(await page.evaluate(()=>document.querySelector('#usageDialog').scrollWidth<=innerWidth));
    await page.click('#usageDialog [data-close]');
    assert.ok(await page.evaluate(()=>document.querySelector('header').scrollWidth<=innerWidth));
    await page.setViewportSize({width:1000,height:700});
    await page.click('#models');
    await page.click('[data-tab=api]');
    await page.click('#add');
    await page.selectOption('#provider','local-hf');
    await page.selectOption('#localModel','gguf:fixture');
    assert.equal(await page.isVisible('#keyLabel'),false);
    await page.click('#edit [data-close]');
    await page.click('#settings [data-close]');
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('mygent:model-installed',{detail:{model:'gguf:fixture'}})));
    await page.locator('.choiceTrigger[data-select=model]').filter({hasText:'Тест GGUF'}).waitFor();
    await page.fill('#prompt','Наступне');
    await page.click('#send');
    await page.locator('.assistant .turn-info').filter({hasText:'Тест GGUF'}).waitFor();
    assert.equal(await page.locator('.assistant .content').last().innerText(),'Локально');
    assert.deepEqual(calls,['/bridge/status','/bridge/codex']);
    assert.deepEqual(errors,[]);
  } finally {await browser.close()}
});
