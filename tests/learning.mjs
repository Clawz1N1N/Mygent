import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {approvedSkill,canLearn,draft} from '../apps/web/learning.js';

const user={role:'user',content:'План\n\nВкладення\nконфіденційні дані',files:1,local:false};
const reply={role:'assistant',content:'1. Підготовка\n2. Пошта me@example.com\n3. token=secret',local:false};
test('Learning drafts exclude attachments and mask common identifiers',()=>{
  const skill=draft(user,reply);
  assert.match(skill.body,/Підготовка/);
  assert.doesNotMatch(skill.body,/example.com|secret|конфіденційні/);
  assert.equal(canLearn(user,{...reply,interrupted:true}),false);
  assert.equal(canLearn(user,{...reply,local:true}),false);
  assert.equal(canLearn({...user,local:undefined},reply),false);
  assert.throws(()=>approvedSkill({name:'a',body:'   '},'id'));
});
const base=process.env.MYGENT_TEST_URL;
test('Learning is opt-in. Drafts require approval, persist edits and support undo and deletion',{skip:!base},async()=>{
  const url=new URL(base);
  assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try{
    const p=await browser.newPage({serviceWorkers:'block'});
    const errors=[], sent=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(5000);
    p.setDefaultNavigationTimeout(30000);
    await p.route('**/*',route=>{
      const req=route.request(),target=new URL(req.url());
      if(target.hostname==='model.invalid') {
        if(target.pathname==='/v1/models'&&req.method()==='GET')return route.fulfill({json:{data:[{id:'fixture'}]}});
        sent.push(req.postData());
        return route.fulfill({json:{choices:[{message:{content:reply.content}}]}});
      }
      if(target.origin!==url.origin)return route.abort();
      return route.continue();
    });
    await p.goto(url.href);
    await p.waitForFunction(()=>!!document.querySelector('#models').onclick);
    await p.click('#models');
    await p.click('#add');
    await p.selectOption('#provider','custom');
    await p.fill('#modelName','fixture');
    await p.fill('#base','https://model.invalid/v1');
    await p.click('#account .primary');
    await p.click('#settings [data-close]');
    await p.fill('#prompt','План');
    await p.click('#send');
    await p.waitForSelector('.assistant .turn-info');
    assert.equal(await p.isVisible('.learning-action'),false);
    await p.click('#profile');
    await p.check('#learningEnabled');
    await p.click('#saveContext');
    await p.click('.learning-action');
    await p.click('#learningDialog button:not(.primary)');
    await p.click('#profile');
    assert.equal(await p.inputValue('#skill'),'');
    await p.click('#saveContext');
    await p.click('.learning-action');
    await p.click('#learningDialog .primary');
    await p.getByText('Undo creation').click();
    await p.click('#profile');
    assert.equal(await p.locator('#skill option').count(),1);
    await p.click('#saveContext');
    await p.click('.learning-action');
    await p.fill('#learningDialog textarea','Перевірено');
    await p.click('#learningDialog .primary');
    await p.waitForSelector('#learningDialog',{state:'hidden'});
    await p.reload();
    await p.waitForFunction(()=>!!document.querySelector('#profile').onclick);
    await p.click('#profile');
    await p.click('#editLearned');
    assert.equal(await p.inputValue('#learningDialog textarea'),'Перевірено');
    await p.fill('#learningDialog textarea','Редакція');
    await p.click('#learningDialog .primary');
    await p.click('#saveContext');
    await p.fill('#prompt','Далі');
    await p.click('#send');
    await p.waitForSelector('.assistant .turn-info');
    assert.equal(sent.length,2);
    assert.match(sent[1],/Редакція/);
    await p.click('#profile');
    await p.click('#drop');
    await p.click('#saveContext');
    await p.click('#profile');
    assert.equal(await p.locator('#skill option').count(),1);
    assert.deepEqual(errors,[]);
  }finally{await browser.close()}
});
