import test from "node:test";
import assert from "node:assert/strict";
import {chromium} from "playwright-core";
import {readFile} from "node:fs/promises";
import {starters} from "../apps/web/catalog-data.js";

test("Catalog opens live, pauses after five pages and switches to installed models offline",
  {skip:!process.env.CHROMIUM_PATH},async t=>{
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
    t.after(()=>browser.close());
    const page=await browser.newPage({viewport:{width:390,height:850}});
    page.setDefaultTimeout(6000);
    const requests=[],errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.route("**/*",async route=>{
      const url=new URL(route.request().url());
      if(url.origin==="https://catalog.test"){
        if(url.pathname==="/")return route.fulfill({contentType:"text/html",body:
          '<!doctype html><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/catalog.css"><dialog id="catalogDialog"><div id="catalogRoot"></div></dialog>'});
        if(["/style.css","/catalog.css","/catalog.js","/catalog-data.js","/engine.js","/agent-queue.js","/mobile.js"].includes(url.pathname))
          return route.fulfill({contentType:url.pathname.endsWith(".js")?"text/javascript":"text/css",body:await readFile("apps/web"+url.pathname)});
        return route.abort();
      }
      assert.equal(url.origin,"https://huggingface.co");
      requests.push(url);
      const n=Number(url.searchParams.get("cursor")||1);
      const headers={"Access-Control-Allow-Origin":"*","Access-Control-Expose-Headers":"Link"};
      if(n<7)headers.Link='<https://huggingface.co/api/models?cursor='+(n+1)+'>; rel="next"';
      const model={id:"example/Live-"+n,sha:"a".repeat(40),gguf:{total:1200000000,architecture:"llama"}};
      return route.fulfill({json:[model,model,{...model,id:"example/TooLarge",gguf:{total:10e9}}],headers});
    });
    await page.goto("https://catalog.test/");
    await page.evaluate(async repo=>{
      const file=repo.files[0];
      await new Promise((resolve,reject)=>{
        const req=indexedDB.open("mygent-gguf",1);
        req.onupgradeneeded=()=>req.result.createObjectStore("models",{keyPath:"id"});
        req.onerror=()=>reject(req.error);
        req.onsuccess=()=>{
          const tx=req.result.transaction("models","readwrite");
          tx.objectStore("models").put({id:"gguf:"+file.sha256,repo,file});
          tx.oncomplete=()=>{req.result.close();resolve();};
        };
      });
      window.addEventListener("mygent:dispatcher-model",e=>window.dispatchChoice=e.detail.model);
      (await import("./catalog.js")).mountCatalog(document.querySelector("#catalogRoot"));
    },starters[0]);
    assert.equal(requests.length,0);
    await page.evaluate(()=>document.querySelector("dialog").showModal());
    const more=page.getByRole("button",{name:"Scan next 500"});
    await more.waitFor();
    assert.equal(requests.length,5);
    assert.match(await page.locator(".cat-info").textContent(),/5 matches · 15 scanned/);
    assert.equal(await page.locator(".cat-card").count(),5);
    await more.click();
    await page.getByText("Live-7",{exact:true}).waitFor();
    assert.equal(requests.length,7);
    assert.ok(await page.locator("dialog").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    const max=page.getByLabel("Maximum billions of parameters");
    await max.fill("1.199");
    assert.equal(await page.getByLabel("Maximum parameters").inputValue(),"1.199");
    assert.equal(await page.locator(".cat-card").count(),0);
    await page.waitForRequest(req=>new URL(req.url()).searchParams.get("num_parameters")==="min:1,max:1199000000");
    await more.waitFor();
    const before=requests.length;
    await page.getByRole("button",{name:/On device/}).click();
    await page.getByRole("button",{name:"Use in chat"}).waitFor();
    await page.getByRole("button",{name:"Set as dispatcher"}).click();
    assert.equal(await page.evaluate(()=>window.dispatchChoice),"gguf:"+starters[0].files[0].sha256);
    assert.equal(requests.length,before);
    assert.deepEqual(errors,[]);
  });
