import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

globalThis.document = {querySelectorAll: () => [], querySelector: () => null}
const {nativeBrowser} = await import('../web/browser.js')

test('private scheme only, browser commands stay separate from desktop APIs', async () => {
  const calls = []
  const bridge = {async postMessage(data) { calls.push(data); return {paused: true} }}
  globalThis.window = {webkit: {messageHandlers: {mygentDevice: bridge}}}
  globalThis.location = {protocol: 'https:'}
  assert.equal(nativeBrowser(), undefined)
  location.protocol = 'mygent:'
  const browser = nativeBrowser()
  assert.equal(browser.ios, true)
  assert.deepEqual(await browser.browser({action: 'launch'}), {paused: true})
  assert.deepEqual(calls, [{op: 'browser', command: {action: 'launch'}}])
  assert.equal(window.mygentDesktop, undefined)
  window.mygentDesktop = {browser() {}}
  assert.equal(nativeBrowser(), window.mygentDesktop)
})

test('app bundle includes the shared browser tool and isolates guest data', async () => {
  const load = file => readFile(new URL(file, import.meta.url), 'utf8')
  const project = await load('project.yml')
  assert.match(project, /path: \.\.\/\.\.\/tools\/browser-extension\/page\.js\s+buildPhase: resources/)
  assert.match(await load('../../tools/browser-extension/page.js'), /function mygentPage\(/)
  const guest = await load('Sources/GuestBrowserPlugin.swift')
  assert.match(guest, /websiteDataStore = \.nonPersistent\(\)/)
  assert.match(guest, /in: nil, in: world/)
  assert.doesNotMatch(guest, /addScriptMessageHandler|setURLSchemeHandler|in: \.page/)
})
