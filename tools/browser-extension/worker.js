// Each controller document gets one fresh tab. Session records contain no DOM,
// messages, cookie data or URLs beyond the origin granted by the user.
importScripts('page.js')
const tabs = chrome.tabs
const sessions = chrome.storage.session
const busy = new Set()
const keyFor = id => 'owner-' + id
const read = async key => (await sessions.get(key))[key]
const save = state => sessions.set({[keyFor(state.owner)]: state})
const closed = {open:false, visible:false, granted:false, paused:false, origin:''}
const grantHelp = 'Show the dedicated tab, click the Mygent Browser toolbar icon there, then retry.'

function controller(url) {
  const {origin, pathname} = new URL(url)
  if (origin === 'https://clawz1n1n.github.io') return ['/Mygent/', '/Mygent/index.html'].includes(pathname)
  return ['http://127.0.0.1:17347', 'http://127.0.0.1:17349'].includes(origin) &&
    ['/', '/index.html'].includes(pathname)
}

function destination(raw) {
  if (typeof raw !== 'string' || raw.length > 2048) throw Error('Invalid address.')
  let url
  try { url = new URL(raw) } catch { throw Error('Invalid address.') }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.username || url.password || url.protocol !== 'https:' && !(url.protocol === 'http:' && local) ||
      controller(url)) throw Error('Choose an HTTPS site or local test page outside Mygent.')
  return url
}

async function status(state) {
  if (!state) return closed
  const tab = await tabs.get(state.target).catch(() => null)
  if (!tab) return closed
  let origin = ''
  try { origin = destination(tab.url).origin } catch {}
  const granted = !!origin && origin === state.origin
  return {open:true, visible:tab.active, paused:state.paused, granted, origin:granted ? origin : ''}
}

async function badge(tabId, text, title) {
  await chrome.action.setBadgeText({tabId, text})
  await chrome.action.setTitle({tabId, title})
}

// Chrome grants activeTab for the clicked tab and revokes it upon leaving the
// site. Never treat a click in an unrelated tab as approval to attach to it.
async function grantTarget(tab) {
  const state = Object.values(await sessions.get(null)).find(s => s.target === tab.id)
  if (!state) return badge(tab.id, '?', 'Open a dedicated tab from Mygent first.')
  if (busy.has(state.owner)) return badge(tab.id, '…', 'Wait for Mygent to finish, then click again.')
  try {
    const origin = destination(tab.url).origin
    const allow = state.origin !== origin
    state.origin = allow ? origin : ''
    state.snapshot = ''
    await save(state)
    await badge(tab.id, allow ? 'ON' : 'OFF', allow ? 'Revoke Mygent access' : 'Allow Mygent access')
  } catch {
    await badge(tab.id, '!', 'This page cannot be controlled.')
  }
}
chrome.action.onClicked.addListener(tab => grantTarget(tab))

tabs.onRemoved.addListener(async id => {
  for (const [key, state] of Object.entries(await sessions.get(null))) {
    if (state.owner === id || state.target === id) await sessions.remove(key)
  }
})
tabs.onUpdated.addListener(async (id, info) => {
  if (info.status === 'loading') {
    const state = await read(keyFor(id))
    if (state) await sessions.remove(keyFor(id))
  } else if (info.status === 'complete') {
    const state = Object.values(await sessions.get(null)).find(s => s.target === id)
    if (state?.origin && !(await status(state)).granted) {
      state.origin = ''
      state.snapshot = ''
      await save(state)
      await badge(id, '', 'Allow Mygent on this dedicated tab')
    }
  }
})

async function run(request, sender) {
  const owner = sender.tab.id
  const key = keyFor(owner)
  const action = request.action
  if (action === 'ping') return {version:1}
  let state = await read(key)
  if (state && state.document !== sender.documentId) state = null
  const current = await status(state)
  if (action === 'status') return current
  if (action === 'open') {
    if (current.open) throw Error('Use Navigate or stop the current browser first.')
    const url = destination(request.url).href
    const tab = await tabs.create({windowId:sender.tab.windowId, active:false, url})
    state = {owner, document:sender.documentId, target:tab.id, paused:false, origin:'', snapshot:''}
    await save(state)
    return status(state)
  }
  if (!current.open) throw Error('Open a dedicated browser tab first.')
  const tabId = state.target
  if (action === 'stop') {
    await sessions.remove(key)
    await tabs.remove(tabId)
    return closed
  }
  if (action === 'pause' || action === 'resume') {
    state.paused = action === 'pause'
    state.snapshot = ''
    await save(state)
  }
  if (['show', 'hide', 'pause', 'resume'].includes(action)) {
    const tab = await tabs.update(['hide','resume'].includes(action) ? owner : tabId, {active:true})
    await chrome.windows.update(tab.windowId, {focused:true})
    return status(state)
  }
  if (state.paused) throw Error('Resume after you finish signing in.')
  if (action === 'navigate' || action === 'back') {
    state.snapshot = ''
    await save(state)
    if (action === 'back') await tabs.goBack(tabId)
    else await tabs.update(tabId, {url:destination(request.url).href})
    return status(state)
  }
  if (!current.granted) throw Error(grantHelp)
  if (!['click','type','scroll','snapshot'].includes(action)) throw Error('Unsupported action.')
  if (action === 'type' && (typeof request.text !== 'string' || request.text.length > 2000)) {
    throw Error('Enter up to 2,000 characters.')
  }
  if (action === 'scroll' && !['up','down'].includes(request.direction)) throw Error('Choose up or down.')
  if (['click','type'].includes(action) && (!state.snapshot || typeof request.target !== 'string' ||
    !request.target.startsWith(state.snapshot + '-'))) throw Error('Choose a control from a fresh snapshot.')
  const snapshot = state.snapshot = action === 'snapshot' ? crypto.randomUUID() : ''
  await save(state)
  const command = {action, target:request.target ?? '', text:request.text ?? '', direction:request.direction ?? ''}
  let result
  try {
    const [frame] = await chrome.scripting.executeScript({
      target:{tabId}, func:mygentPage, args:[state.origin, snapshot, command]
    })
    result = frame?.result
  } catch {
    throw Error('Page unavailable or already navigating. Check the tab before trying another action.')
  }
  if (!result || result.error) throw Error(result?.error || 'The page changed. Check the tab.')
  if (action !== 'snapshot') return status(state)
  const latest = await status(state)
  if (!latest.granted || latest.origin !== current.origin) throw Error(grantHelp)
  return {...latest, ...result}
}

chrome.runtime.onMessage.addListener((request, sender, send) => {
  if (!sender.tab || sender.frameId !== 0 || !sender.documentId || !controller(sender.url)) return
  const owner = sender.tab.id
  if (busy.has(owner)) {
    send({ok:false, error:'Wait for the current browser action.'})
    return
  }
  busy.add(owner)
  run(request, sender).then(result => send({ok:true, result}), error => {
    // Browser errors can contain a URL and site data.
    send({ok:false, error:/https?:\/\//i.test(error.message) ? 'Browser action unavailable.' : error.message})
  }).finally(() => busy.delete(owner))
  return true
})
