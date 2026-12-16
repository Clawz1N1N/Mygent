import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {fileURLToPath} from 'node:url';

const executablePath = process.env.CHROMIUM_PATH;
test('IndexedDB serializes two tabs and retains counters across reloads', {skip: !executablePath}, async () => {
  const browser = await chromium.launch({executablePath});
  const base = 'http://127.0.0.1:19998';
  const context = await browser.newContext({serviceWorkers:'block', viewport:{width:360, height:720}});
  let calls = 0;
  try {
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== base) return route.abort();
      if (url.pathname === '/') return route.fulfill({contentType:'text/html', body:
        '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css">' +
        '<link rel="stylesheet" href="/budgets.css"><canvas hidden></canvas>' +
        '<div><button id="limitsLink">Limits</button><button id="add"></button><div id="usageBody"></div></div>'});
      if (/^\/(?:providers|ui|usage|budgets|budgets-ledger|media-input|subscription-link)\.js$|^\/(?:style|budgets)\.css$/.test(url.pathname)) {
        return route.fulfill({path:fileURLToPath(new URL('../apps/web' + url.pathname, import.meta.url))});
      }
      if (url.pathname === '/chat/completions') {
        calls++;
        return route.fulfill({json:{choices:[{message:{content:'yes'}}], usage:{prompt_tokens:12, completion_tokens:4}}});
      }
      return route.abort();
    });
    async function attach(page) {
      page.setDefaultTimeout(10000);
      await page.goto(base);
      await page.evaluate(async () => {
        const {initBudgets} = await import('./budgets.js');
        const {generate} = await import('./providers.js');
        const profile = {provider:'custom', id:'test-account', label:'Fixture',
          model:'test-model', key:'secret-key', baseUrl:location.origin};
        initBudgets({profiles:() => [profile]});
        document.getElementById('limitsLink').onclick = () => document.querySelector('.budget-open').click();
        window.ask = () => generate({accounts:[profile], messages:[{role:'user',content:'secret-message'}]})
          .then(r => r.text, error => error.message);
      });
    }
    const a = await context.newPage(), b = await context.newPage();
    await Promise.all([attach(a), attach(b)]);
    await a.click('#limitsLink');
    await a.selectOption('#budgetScope', {label:'Model · OpenAI-compatible API / test-model'});
    await a.fill('#budgetRequests', '1');
    await a.fill('#budgetTokens', '400');
    await a.selectOption('#budgetWait', '0');
    await a.click('#budgetsDialog .primary');
    await a.locator('.budget-summary button').waitFor();
    const result = await Promise.all([a.evaluate(() => window.ask()), b.evaluate(() => window.ask())]);
    assert.ok(result.includes('yes'));
    assert.match(result.join(' '), /Local request or token limit/);
    await attach(a);
    assert.match(await a.evaluate(() => window.ask()), /Local request or token limit/);
    assert.equal(calls, 1);
    await a.locator('.budget-open').last().click();
    const rule = a.locator('.budget-summary button');
    assert.match(await rule.innerText(), /Requests 1 \/ 1 · Tokens 16 \/ 400/);
    assert.equal(await a.locator('#budgetsDialog').evaluate(el => el.scrollWidth <= el.clientWidth), true);
    await rule.click();
    assert.equal(await a.inputValue('#budgetRequests'), '1');
    assert.equal(await a.inputValue('#budgetWait'), '0');
    const ledger = await a.evaluate(async () => (await import('./budgets-ledger.js')).budgetSnapshot());
    assert.doesNotMatch(JSON.stringify(ledger), /secret|http:|Fixture/);
    await a.fill('#budgetRequests', '');
    await a.fill('#budgetTokens', '');
    await a.click('#budgetsDialog .primary');
    await rule.waitFor({state:'hidden'});
    assert.equal(await b.evaluate(() => window.ask()), 'yes');
    assert.equal(calls, 2);
  } finally {
    await browser.close();
  }
});
