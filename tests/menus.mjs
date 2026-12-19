import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {serve} from '../tools/subscriptions.mjs';

test('composer menus separate accounts, retain native events and stay within a phone screen', {
  skip: !process.env.CHROMIUM_PATH,
}, async t => {
  const server = await serve({port:0});
  t.after(() => server.close());
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  t.after(() => browser.close());
  const page = await browser.newPage({serviceWorkers:'block'});
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', e=>errors.push(e.message));
  await page.route('**/bridge/**', r=>r.abort());
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  await page.locator('.choiceTrigger[data-select=model]').waitFor();
  await page.evaluate(async()=>{
    const {storage,transact}=await import('./store.js');
    const accounts=['alice','bob'].map(id=>({id,label:id+'@example.test',provider:'codex',
      cliProfile:id,model:'test-model',enabled:true,fallback:false,baseUrl:''}));
    accounts.push({id:'api',label:'Very long account name on a private server',provider:'openai',
      model:'custom-chat-model-with-a-long-name',enabled:true,fallback:false,baseUrl:'https://example.test/v1'});
    const db=await storage();
    await transact(db,s=>s.put({id:'accounts',accounts,selected:'alice'},'accounts'));
    db.close();
  });
  await page.reload();
  assert.deepEqual(errors,[]);
  const trigger = name=>page.locator('.choiceTrigger[data-select="'+name+'"]');
  const menu=page.locator('#composerChoices'),search=menu.getByRole('combobox');
  await trigger('model').press('ArrowDown');
  await search.fill('test-model bob');
  assert.equal(await menu.getByRole('option').count(),1);
  assert.match(await menu.getByRole('option').innerText(),/bob@example.test/);
  await search.press('Enter');
  assert.equal(await page.inputValue('#model'),'bob');
  assert.equal(await trigger('model').evaluate(el=>el===document.activeElement),true);
  await trigger('mode').click();
  await search.press('ArrowDown');
  await search.press('Enter');
  assert.equal(await page.inputValue('#mode'),'chat');
  await trigger('permissions').click();
  await search.fill('does-not-exist');
  assert.equal(await menu.getByRole('option').count(),0);
  await search.press('Escape');
  assert.equal(await page.inputValue('#permissions'),'ask');
  await page.selectOption('#permissions','risky');
  assert.equal(await trigger('permissions').getAttribute('data-access'),'risky');
  await trigger('model').click();
  await menu.getByRole('option').filter({hasText:'custom-chat'}).click();
  assert.equal(await page.inputValue('#model'),'api');
  assert.ok(await trigger('effort').isVisible());
  for(const [width,height] of [[1280,750],[760,700],[360,600],[320,500],[670,290]]){
    await page.setViewportSize({width,height});
    const attach=await page.locator('#attach').boundingBox();
    const send=await page.locator('#send').boundingBox();
    assert.ok(Math.abs(attach.y-send.y)<8 && send.x+send.width<=width,'controls at '+width);
    for(const name of ['permissions','mode','model','effort']){
      await trigger(name).click();
      const box=await menu.boundingBox();
      assert.ok(box && box.x>=0 && box.y>=0 && box.x+box.width<=width && box.y+box.height<=height,name+' at '+width);
      await search.press('Escape');
    }
  }
  await page.setViewportSize({width:320,height:500});
  await trigger('mode').click();
  await search.fill('team');
  await search.press('Enter');
  assert.ok(await page.locator('#participants').isVisible());
  const send=await page.locator('#send').boundingBox();
  assert.ok(send.x+send.width<=320,'team controls fit the screen');
  await trigger('model').click();
  await menu.getByRole('option').last().click();
  assert.ok(await page.locator('#settings').isVisible());
  assert.equal(await page.inputValue('#model'),'api');
  assert.deepEqual(errors,[]);
});
