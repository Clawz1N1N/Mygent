import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';

test('Token history uses local days and Monday weeks, with no double counting of cache or estimates',
  {skip:!process.env.CHROMIUM_PATH},async t=>{
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
    t.after(()=>browser.close());
    const page=await browser.newPage({timezoneId:'America/New_York',viewport:{width:360,height:750}});
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',async route=>{
      const {origin,pathname}=new URL(route.request().url());
      if(origin!=='https://usage.test')return route.abort();
      if(pathname==='/')return route.fulfill({contentType:'text/html',body:
        '<!doctype html><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/usage.css">'+
        '<button id="usageOpen"></button><dialog id="usageDialog"><div id="usageBody"></div></dialog>'});
      if(!/^\/[a-z-]+\.(js|css)$/.test(pathname))return route.abort();
      return route.fulfill({contentType:pathname.endsWith('js')?'text/javascript':'text/css',
        body:await readFile('apps/web'+pathname)});
    });
    await page.goto('https://usage.test/');
    await page.evaluate(async()=>{
      const {initUsage}=await import('./usage-ui.js');
      // Monday immediately after the US clock moves forward one hour.
      Date.now=()=>+new Date(2026,2,9,12);
      const record={provider:'ollama',accountId:'a',model:'test',estimated:[],input:40,output:10,cached:20};
      const stamp=(day,hour=8)=>+new Date(2026,2,day,hour);
      const chat={messages:[
        {time:stamp(2),usage:[record]},
        {time:stamp(3),usage:[record]},
        {time:stamp(6),usage:[record,record]},
        {time:stamp(8,23),usage:[{...record,cached:undefined,estimated:['output']}]},
        {time:stamp(9),usage:[record]},
        {time:stamp(9),archivedUsage:[record]},
        {usage:[record]},
      ]};
      window.usage=initUsage([chat],()=>chat,{accounts:()=>[{id:'a',provider:'ollama',model:'test'}]});
    });
    await page.click('#usageOpen');
    const bars=page.locator('.usage-column'),detail=page.locator('.usage-chart output');
    assert.equal(await bars.count(),7);
    assert.match(await detail.innerText(),/Mar 9.*50 tokens.*input 40.*output 10.*cache 20/i);
    const heights=await bars.last().locator('.usage-stack span').evaluateAll(parts=>parts.map(x=>x.style.height));
    assert.deepEqual(heights,['10%','20%','20%']);
    await bars.nth(5).click();
    assert.match(await detail.innerText(),/Mar 8.*≈50 tokens.*output ≈10.*cache —/i);
    await page.getByRole('button',{name:'Weekly'}).click();
    assert.equal(await bars.count(),8);
    await bars.nth(6).click();
    assert.match(await detail.innerText(),/Mar 2.*8.*≈250 tokens.*cache ≥80.*Requests 5/i);
    await page.evaluate(()=>window.usage.draw());
    assert.equal(await bars.count(),8);
    assert.match(await detail.innerText(),/≈250 tokens/);
    assert.ok(await page.locator('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.getByRole('button',{name:'Daily'}).click();
    assert.equal(await bars.count(),7);
    assert.deepEqual(errors,[]);
  });
