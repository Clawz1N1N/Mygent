import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

test('Rune searches only the selected page, treats queries as text and wraps', async () => {
  const source = await readFile('apps/rune/src/site_agent.rs', 'utf8')
  const template = source.match(/"(location\.href===\{url\}[^"]+)"/)[1]
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  try {
    const page = await browser.newPage()
    await page.setContent('<p>Rune first</p><p>Rune second</p>')
    const find = (query, back=false, url=page.url()) => page.evaluate(
      template.replace(/\{(url|query|back)\}/g, (_, key) => JSON.stringify({url,query,back}[key]))
    )
    const selected = () => page.evaluate(() => getSelection().anchorNode.parentElement.textContent)
    assert.equal(await find('Rune'), true)
    assert.equal(await selected(), 'Rune first')
    assert.equal(await find('Rune',true), true)
    assert.equal(await selected(), 'Rune second')
    assert.equal(await find('Rune',false,'https://other.test/'), null)
    assert.equal(await find('");window.injected=true;//'), false)
    assert.equal(await page.evaluate(() => window.injected), undefined)
  } finally {
    await browser.close()
  }
})
