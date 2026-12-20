import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {serve} from '../tools/subscriptions.mjs';
import {previewProfile} from '../apps/web/profile-sync.js';

const blank = {kind:'mygent-profile',version:1,projects:[],chats:[],accounts:[],skills:[],
  instructions:'',memory:'',theme:null,locale:null,mcp:[]};
test('profile validation rejects active configuration, unsafe destinations and oversized payloads',async()=>{
  const account = {provider:'custom',baseUrl:'https://example.test/v1',model:'test',label:'Demo'};
  const chat = {title:'Example',updated:0,project:null,memory:'',messages:[{role:'user',content:'hello'}]};
  for(const change of [
    {plugins:[]},{locale:'unexpected'},{skills:[{id:'active',name:'x',body:'text'}]},
    {accounts:[{...account,enabled:true}]},{accounts:[{...account,key:'private'}]},
    {accounts:[{...account,provider:'codex'}]},{accounts:[{...account,baseUrl:'https://localhost/v1'}]},
    {accounts:[{...account,baseUrl:'https://user:password@test.test'}]},
    {accounts:[{...account,model:'gguf:local'}]},{mcp:['http://remote.test']},
    {mcp:['https://test.test/?token=private']},{chats:[{...chat,project:1}]},
    {chats:[{...chat,messages:[{role:'user',content:'test',local:false}]}]},
    {chats:[{...chat,messages:[{role:'system',content:'test'}]}]},
  ])await assert.rejects(previewProfile({...blank,...change}));
  await assert.rejects(previewProfile({...blank,memory:'Ж'.repeat(2100000)}),/4 MiB/);
});

test('sync copies safe data across isolated browsers, remaps links, stages notes and handles repeats', {
  skip:!process.env.CHROMIUM_PATH,
},async t=>{
  const server=await serve({port:0});
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  t.after(()=>browser.close());
  async function device() {
    const page=await browser.newPage({serviceWorkers:'block'});
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==base||route.request().method()!=='GET')return route.abort();
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<main></main>'});
      return route.continue();
    });
    await page.goto(base);
    await page.evaluate(async()=>{
      window.sync=await import('./profile-sync.js');
      const {storage,transact}=await import('./store.js');
      const db=await storage();
      window.write=rows=>transact(db,s=>{for(const row of rows)s.put(row,row.id);});
      window.read=()=>transact(db,s=>s.getAll(),'readonly');
    });
    return page;
  }
  const a=await device(), b=await device();
  const data=await a.evaluate(async()=>{
    const api={id:'private-id',provider:'openai',baseUrl:'https://api.openai.com/v1',model:'alpha',label:'Remote',
      enabled:true,fallback:true,key:'private-key',cliProfile:'private-login',modalities:['text','image']};
    localStorage.setItem('mygent.language','ja');
    localStorage.setItem('mygent.mcp.servers.v1',JSON.stringify(['https://mcp.test/path','https://other.test/token/private-key']));
    await window.write([
      {id:'theme',dark:true},
      {id:'context',skill:'private-skill',memory:'!all',instructions:'Remote instruction',skills:[{id:'private-skill',name:'Remote',body:'Demo'}]},
      {id:'accounts',selected:api.id,accounts:[api,{...api,provider:'codex'},{...api,provider:'ollama'},
        {...api,provider:'local-hf',model:'gguf:private'},{...api,provider:'custom',baseUrl:'http://localhost:8000'}]},
      {id:'private-project',kind:'project',name:'Design',memory:'!project'},
      {id:'private-chat',title:'Review',memory:'!chat',updated:3,projectId:'private-project',routeId:'private-route',
        messages:[{role:'user',local:false,command:true,content:'Hello'},{role:'assistant',content:'Done',
          usage:[{accountId:'private-id',model:'private',input:1,output:2}]}]},
    ]);
    return sync.snapshotProfile();
  });
  assert.doesNotMatch(JSON.stringify(data),/private|local-hf|ollama|gguf|codex|command|routeId/);
  assert.equal(data.accounts.length,1);
  assert.deepEqual(data.mcp,['https://mcp.test/path']);
  const state=await b.evaluate(async data=>{
    localStorage.setItem('mygent.language','uk');
    localStorage.setItem('mygent.mcp.servers.v1','["https://local.test/mcp"]');
    await write([{id:'theme',dark:false},{id:'context',skill:'mine',skills:[{id:'mine',name:'My skill',body:'My text'}],
      instructions:'Keep',memory:'!mine'}]);
    const preview=await sync.previewProfile(data);
    const before=(await read()).length;
    data.instructions='Tampered';
    await Promise.all([preview.apply(),preview.apply()]);
    await sync.mountReview(document.querySelector('main'));
    return {before,rows:await read(),locale:localStorage.getItem('mygent.language'),mcp:localStorage.getItem('mygent.mcp.servers.v1')};
  },data);
  assert.equal(state.before,2);
  const project=state.rows.find(r=>r.kind==='project'), chats=state.rows.filter(r=>r.messages);
  assert.equal(chats.length,1);
  assert.equal(chats[0].restored,true);
  assert.equal(chats[0].projectId,project.id);
  assert.equal(chats[0].memory,undefined);
  assert.equal(project.memory,undefined);
  const accounts=state.rows.find(r=>r.id==='accounts').accounts;
  assert.deepEqual(accounts.map(a=>[a.enabled,a.fallback]),[[false,false]]);
  const context=state.rows.find(r=>r.id==='context');
  assert.deepEqual([context.skill,context.instructions,context.memory,context.skills.length],['mine','Keep','!mine',2]);
  assert.equal(state.locale,'uk');
  assert.equal(state.rows.find(r=>r.id==='theme').dark,false);
  assert.deepEqual(JSON.parse(state.mcp),['https://local.test/mcp','https://mcp.test/path']);
  assert.equal(await b.locator('details').count(),4);
  assert.doesNotMatch(JSON.stringify(state),/Tampered|private/);
  const note=b.locator('details').filter({hasText:'Shared instructions'});
  await note.locator('summary').click();
  await note.getByText('Discard').click();
  await note.waitFor({state:'detached'});
  assert.equal(await b.locator('details').count(),3);
});

test('desktop bookmark opt-in survives encrypted workspace backup and merges only after confirmation',{skip:!process.env.CHROMIUM_PATH},async t=>{
  const host=await serve({port:0})
  t.after(()=>host.close())
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page=await browser.newPage({serviceWorkers:'block'})
  await page.goto('http://127.0.0.1:'+host.address().port)
  const result=await page.evaluate(async()=>{
    const {snapshotProfile}=await import('./profile-sync.js')
    const {saveWorkspaceArchive,reviewWorkspaceArchive}=await import('./cloud.js')
    let library={engine:'brave',bar:'always',bookmarks:[
      {url:'https://example.org/docs',title:'Public docs'},
      {url:'https://example.org/private?token=hidden',title:'Private'},
      {url:'http://127.0.0.1:6080/',title:'Local'}
    ]}
    window.mygentDesktop={browserLibrary:async data=>data?(library=data):library}
    const off=await snapshotProfile()
    localStorage.setItem('mygent.syncBookmarks','1')
    const snapshot=await snapshotProfile()
    const archive=await saveWorkspaceArchive('local fixture passphrase')
    library={engine:'google',bar:'home',bookmarks:[{url:'https://example.net/',title:'Own'}]}
    const review=await reviewWorkspaceArchive(archive,'local fixture passphrase')
    window.confirm=()=>false
    await review.apply()
    const declined=library.bookmarks.length
    window.confirm=()=>true
    await review.apply()
    await review.apply()
    return {off:off.browser===undefined,exported:snapshot.browser.bookmarks,encrypted:!archive.includes('example.org'),declined,library}
  })
  assert.equal(result.off,true)
  assert.equal(result.encrypted,true)
  assert.equal(result.declined,1)
  assert.deepEqual(result.exported,[{url:'https://example.org/docs',title:'Public docs'}])
  assert.equal(result.library.engine,'brave')
  assert.deepEqual(result.library.bookmarks.map(b=>b.title),['Own','Public docs'])
})
