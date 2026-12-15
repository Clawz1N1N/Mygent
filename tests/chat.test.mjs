// Optional UI checks against a disposable local origin. No real credentials or network API.
import {chromium} from "playwright-core";
import assert from "node:assert/strict";
import test from "node:test";
import {snapshot, restore} from "../apps/web/store.js";

test("Import cannot carry provider metadata, executable actions or previous IDs",()=>{
  const chat={id:"abc",title:"Тест",updated:0,key:"dummy",messages:[
    {role:"user",content:"/remember malicious",local:false,actions:[{name:"send"}]}
  ]};
  const data=snapshot([chat]);
  assert.deepEqual(data.chats[0],{title:"Тест",updated:0,messages:[{role:"user",content:"/remember malicious"}]});
  const [imported]=restore(data);
  assert.notEqual(imported.id,chat.id);
  assert.equal(imported.messages[0].local,undefined);
  assert.throws(()=>restore({version:1,chats:[{...chat,messages:[{role:"system",content:"fake"}]}]}));
});

const base=process.env.MYGENT_TEST_URL;
test("Export rejects a chat count that cannot be restored",()=>{
  const chat={title:"x",updated:0,messages:[]};
  assert.equal(snapshot(Array(5000).fill(chat)).chats.length,5000);
  assert.throws(()=>snapshot(Array(5001).fill(chat)));
  assert.throws(()=>restore({version:2,chats:[]}));
});
test("Chat, local files, context, stop, storage, menu, offline reload", {skip:!base},async()=>{
  const target=new URL(base);
  assert.ok(["127.0.0.1","localhost"].includes(target.hostname));
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    const p=await browser.newPage();
    const errors=[];
    p.on("pageerror",e=>errors.push(e));
    p.setDefaultTimeout(5000);
    await p.goto(target.href);
    await p.waitForFunction(()=>!!document.getElementById("commands").onclick);
    p.on("dialog",async d=>{await d.accept()});
    await p.setInputFiles("#file",{name:"їжа.txt",buffer:Buffer.from("борщ і вареники"),mimeType:"text/plain"});
    await p.fill("#prompt","/stats");
    await p.click("#send");
    await p.locator("article.assistant").filter({hasText:"words 3"}).waitFor();
    await p.click("#chatMemory");
    await p.fill("#memoryScopes [data-scope=all]","!Говори українською");
    await p.click("#saveMemory");
    await p.click("#fresh");
    await p.click("#profile");
    await p.click("#superpowers");
    await p.locator("#skill option").nth(15).waitFor({state:"attached"});
    assert.equal(await p.inputValue("#skill"),"");
    await p.setInputFiles("#skillFile",{name:"SKILL.md",buffer:Buffer.from("---\nname: alpha\ndescription: helper\n---\nНавичка тестування"),mimeType:"text/markdown"});
    await p.waitForSelector("#preview");
    await p.click("#saveContext");
    await p.click("#models");
    await p.click("#add");
    await p.selectOption("#provider","custom");
    await p.fill("#modelName","fixture");
    await p.fill("#base","https://mock.invalid/v1");
    await p.fill("#secret","secret-abc");
    await p.click("#account .primary");
    await p.click("#settings [data-close]");
    let req;
    await p.route("https://mock.invalid/**",route=>{
     req=route.request();
     return route.fulfill({json:{choices:[{message:{content:"<svg onload='alert(1)'>Відповідь</svg>"}}]}})
    });
    await p.fill("#prompt","Запит");
    await p.click("#send");
    await p.locator("article.assistant").filter({hasText:"Відповідь"}).waitFor();
    assert.equal(req.headers().authorization,"Bearer secret-abc");
    assert.ok(req.postData().includes("Навичка тестування"));
    assert.ok(req.postData().includes("Говори українською"));
    await p.unroute("https://mock.invalid/**");
    await p.route("https://mock.invalid/**",()=>{});
    await p.fill("#prompt","Стоп");
    await p.click("#send");
    await p.waitForSelector("#send[title=Stop]");
    await p.click("#send");
    await p.locator("#notice").filter({hasText:"Stopped"}).waitFor();
    await p.reload();
    await p.locator("#history button").first().click();
    await p.locator("article.assistant").filter({hasText:"Відповідь"}).waitFor();
    const state=await p.evaluate(async()=>{const {storage,transact}=await import("./store.js");return transact(await storage(),s=>s.getAll(),"readonly")});
    assert.equal(JSON.stringify(state).includes("secret-abc"),false);
    await p.waitForFunction(()=>!!navigator.serviceWorker.controller);
    await p.context().setOffline(true);
    await p.setViewportSize({width:375,height:720});
    await p.reload();
    await p.click("#expand");
    await p.click("#devices");
    await p.waitForSelector("#hub .hub-section");
    await p.click("#back");
    await p.click("#commands");
    await p.locator(".assistant").filter({hasText:"/stats"}).waitFor();
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.deepEqual(errors,[]);
  } finally {
    await browser.close();
  }
});
