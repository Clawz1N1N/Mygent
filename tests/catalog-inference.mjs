// Optional real inference check. Set MYGENT_GGUF to a local starter Q4_K_M GGUF, or "hub" to download it.
import {chromium} from "playwright-core";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {createReadStream} from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import {starters} from "../apps/web/catalog-data.js";
import {fileURL} from "../apps/web/engine.js";

const fixture=process.env.MYGENT_GGUF;
test("GGUF runs offline after install, reload and network shutdown",{skip:!fixture,timeout:240000},async t=>{
  const repo=starters[process.env.MYGENT_LFM3 ? 0 : 1],file=repo.files[0];
  const html=await readFile("apps/web/index.html","utf8");
  const assets=["/engine.js","/agent-queue.js","/engine-runtime.js","/engine.wasm","/engine-compat.wasm",
    "/catalog.js","/catalog-data.js","/mobile.js","/style.css","/catalog.css"];
  const server=createServer(async(req,res)=>{
    if(req.url==="/fixture" && fixture!=="hub"){
      res.setHeader("Access-Control-Allow-Origin","*");
      return createReadStream(fixture).on("error",()=>res.destroy()).pipe(res);
    }
    if(req.url==="/"){
      res.setHeader("Content-Type","text/html");
      return res.end("<!doctype html>"+html.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/)[0]+
        '<link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/catalog.css"><dialog id="catalogDialog" open><div id="root"></div></dialog>');
    }
    if(req.url==="/test-sw.js"){
      res.setHeader("Content-Type","text/javascript");
      return res.end('oninstall=e=>e.waitUntil(caches.open("test").then(c=>c.addAll('+JSON.stringify(["/",...assets])+')));onfetch=e=>{if(e.request.url.startsWith(location.origin+"/"))e.respondWith(caches.match(e.request))}');
    }
    if(assets.includes(req.url)){
      res.setHeader("Content-Type",req.url.endsWith(".wasm")?"application/wasm":req.url.endsWith(".css")?"text/css":"text/javascript");
      return res.end(await readFile("apps/web"+req.url));
    }
    res.writeHead(404).end();
  });
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  t.after(()=>server.close());
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:820}});
  page.on("pageerror",err=>console.error(err.message));
  page.on("console",m=>{if(m.type()==="error") console.error(m.text())});
  await page.goto("http://127.0.0.1:"+server.address().port);
  await page.evaluate(async()=>{await navigator.serviceWorker.register("/test-sw.js");await navigator.serviceWorker.ready});
  if(fixture!=="hub") await page.route(fileURL(repo,file),route=>route.fulfill({
    status:302,headers:{"access-control-allow-origin":"*",location:page.url()+"fixture"}
  }));
  await page.route("https://huggingface.co/api/models?*",route=>route.abort());
  await page.evaluate(async()=>{
    window.addEventListener("mygent:model-installed",e=>window.chosen=e.detail.model);
    (await import("./catalog.js")).mountCatalog(document.querySelector("#root"));
  });
  assert.equal(await page.getByLabel("Maximum billions of parameters").inputValue(),"9");
  await page.getByRole("button",{name:"Offline examples"}).click();
  await page.getByLabel("Search models").fill(repo.id);
  assert.equal(await page.locator(".cat-card").count(),1);
  assert.ok(await page.locator("dialog").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.getByRole("button",{name:/Install ·/}).click();
  await page.getByRole("button",{name:"Use in chat"}).click({timeout:150000});
  const id=await page.evaluate(()=>window.chosen);
  assert.equal(id,"gguf:"+file.sha256);
  await page.context().setOffline(true);
  const external=[];
  page.on("request",r=>{if(r.url().startsWith("https:"))external.push(r.url())});
  await page.reload();
  const result=await page.evaluate(async model=>{
    const {localGenerate,localModels,removeModel}=await import("./engine.js");
    const [saved]=await localModels();
    let tokens="",usage;
    const answer=await localGenerate({model,messages:[{role:"user",content:"What is 2 + 2? Answer with only the number."}],
      onToken:chunk=>{tokens+=chunk},onUsage:data=>{usage=data}});
    await removeModel(model);
    return {answer,tokens,usage,saved,remaining:await localModels()};
  },id);
  assert.equal(result.saved.id,id);
  assert.equal(result.answer,result.tokens);
  assert.ok(result.usage?.prompt_tokens>0 && result.usage?.completion_tokens>0,JSON.stringify(result.usage));
  assert.ok(result.answer.trim().length);
  assert.deepEqual(result.remaining,[]);
  assert.deepEqual(external,[]);
  t.diagnostic(result.saved.label+" · "+result.answer.slice(0,80));
});
