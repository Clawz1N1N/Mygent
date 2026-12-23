// Each controller document gets one fresh tab. Session records contain no DOM,
// messages, cookie data or URLs beyond the origin granted by the user.
if (typeof importScripts === 'function') importScripts('page.js')
const api = globalThis.browser || chrome
const tabs = api.tabs
const sessions = api.storage.session
const busy = new Set()
const keyFor = id => 'owner-' + id
const read = async key => (await sessions.get(key))[key]
const save = state => sessions.set({[keyFor(state.owner)]: state})
const closed = {open:false, visible:false, granted:false, paused:false, origin:''}
const grantHelp = 'Show the dedicated tab, choose Allow site in the Mygent Browser toolbar popup, then refresh.'

function controller(url) {
  if (!url) return false
  const {origin, pathname} = new URL(url)
  return origin === 'https://clawz1n1n.github.io' && ['/Mygent/', '/Mygent/index.html', '/Mygent/rune.html'].includes(pathname)
}

function destination(raw) {
  if (typeof raw !== 'string' || raw.length > 2048) throw Error('Invalid address.')
  let url
  try { url = new URL(raw) } catch { throw Error('Invalid address.') }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.username || url.password || url.protocol !== 'https:' && !(url.protocol === 'http:' && local) ||
      url.origin === 'https://clawz1n1n.github.io' || (local && ['17347','17349'].includes(url.port))) throw Error('Choose an HTTPS site or local test page outside Mygent.')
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
  await api.action.setBadgeText({tabId, text})
  await api.action.setTitle({tabId, title})
}

// The browser grants activeTab for the clicked tab and revokes it upon leaving the
// site. Never treat a click in an unrelated tab as approval to attach to it.
async function grantTarget(tab, expected, screen=false) {
  const state = Object.values(await sessions.get(null)).find(s => s.target === tab.id)
  if (!state) return badge(tab.id, '?', 'Open a dedicated tab from Mygent first.')
  if (busy.has(state.owner)) return badge(tab.id, '…', 'Wait for Mygent to finish, then click again.')
  try {
    const origin = destination(tab.url).origin
    if (expected && (origin !== expected.origin || state.owner !== expected.owner || state.document !== expected.document ||
        (state.origin === origin) !== expected.granted)) throw Error('This page changed. Reopen the popup.')
    const allow = state.origin !== origin
    state.screenUntil = allow && screen === true ? Date.now()+300000 : 0
    state.visual = null
    state.origin = allow ? origin : ''
    state.snapshot = ''
    await save(state)
    await announce(state)
    await badge(tab.id, allow ? 'ON' : 'OFF', allow ? 'Revoke Mygent access' : 'Allow Mygent access')
    return true
  } catch {
    await badge(tab.id, '!', 'This page cannot be controlled.')
  }
}
// Only a trusted toolbar popup can change access. A web page message cannot.
async function toolbar(request) {
  const [tab] = await tabs.query({active:true, currentWindow:true})
  if (!tab || tab.id !== request.tab) return {error:'The active tab changed. Reopen the popup.'}
  const state = Object.values(await sessions.get(null)).find(s => s.target === tab.id)
  if (!state) return {}
  let origin
  try { origin = destination(tab.url).origin } catch { return {error:'Unavailable on this page.'} }
  if (request.op === 'toggle') {
    if (!request.expected || busy.has(state.owner)) return {error:'Wait for the current action, then retry.'}
    if (await grantTarget(tab, request.expected, request.screen) !== true)
      return {error:'The page changed. Reopen the popup.'}
    const updated = await read(keyFor(state.owner))
    if (!updated || updated.target !== tab.id || updated.origin !== (request.expected.granted ? '' : request.expected.origin))
      return {error:'The page changed. Reopen the popup.'}
    return {granted:!!updated.origin}
  }
  return {origin, granted:state.origin === origin, owner:state.owner, document:state.document}
}

const announce = state => tabs.sendMessage(state.owner,
  {op:'screenGrant',until:state.screenUntil || 0}, {frameId:0}).catch(() => {})
tabs.onRemoved.addListener(async id => {
  for (const [key, state] of Object.entries(await sessions.get(null))) {
    if (state.target === id) await announce({...state,screenUntil:0})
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
      state.screenUntil = 0
      state.visual = null
      await announce(state)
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
  if (request.visual) return visual(request, state, current)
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
    await announce({...state,screenUntil:0})
    await tabs.remove(tabId)
    return closed
  }
  if (action === 'pause' || action === 'resume') {
    state.paused = action === 'pause'
    state.visual = null
    if (state.paused) { state.screenUntil = 0; await announce(state) }
    state.snapshot = ''
    await save(state)
  }
  if (['show', 'hide', 'pause', 'resume'].includes(action)) {
    const tab = await tabs.update(['hide','resume'].includes(action) ? owner : tabId, {active:true})
    await api.windows.update(tab.windowId, {focused:true})
    return status(state)
  }
  if (state.paused) throw Error('Resume after you finish signing in.')
  if (action === 'navigate' || action === 'back') {
    state.visual = null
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
  if(state.visual)state.visual.frame=null
  const snapshot = state.snapshot = action === 'snapshot' ? crypto.randomUUID() : ''
  await save(state)
  const command = {action, target:request.target ?? '', text:request.text ?? '', direction:request.direction ?? ''}
  let result
  try {
    const [frame] = await api.scripting.executeScript({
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

api.runtime.onMessage.addListener((request, sender, send) => {
  if (sender.id !== api.runtime.id) return
  if (sender.url === api.runtime.getURL('popup.html')) {
    toolbar(request).then(send, () => send({error:'Reopen the extension on the dedicated tab.'}))
    return true
  }
  if (!sender.tab || sender.frameId !== 0 || !controller(sender.url)) return
  // Firefox may omit documentId. The injected isolated script generates
  // a document-scoped ID that page messages cannot choose.
  const documentId = sender.documentId || request.document
  if (typeof documentId !== 'string' || !/^[\w-]{1,80}$/.test(documentId)) return
  const owner = sender.tab.id
  if (busy.has(owner)) {
    send({ok:false, error:'Wait for the current browser action.'})
    return
  }
  busy.add(owner)
  run(request, {tab:sender.tab, documentId}).then(result => send({ok:true, result}), error => {
    // Browser errors can contain a URL and site data.
    send({ok:false, error:/https?:\/\//i.test(error.message) ? 'Browser action unavailable.' : error.message})
  }).finally(() => busy.delete(owner))
  return true
})

// A screen grant is narrower than the regular browser session. Only the
// approved site in the dedicated tab may be visible during a capture.
async function visual(request,state,current) {
  if (!state || !current.granted || state.paused || !(state.screenUntil>Date.now()))
    throw Error('Allow screen actions from the extension popup on the target site.')
  const tabId=state.target
  if(request.visual==='start' && request.consent===true){
    state.visual={session:crypto.randomUUID()}
    await save(state)
    return {session:state.visual.session,expiresAt:state.screenUntil,targets:[{id:String(tabId),title:current.origin}]}
  }
  const v=state.visual
  if(!v||v.session!==request.session)throw Error('Screen session expired.')
  if(request.visual==='stop'){
    state.visual=null
    state.screenUntil=0
    await save(state)
    await announce(state)
    return {}
  }
  const page=async command=>{
    const [r]=await api.scripting.executeScript({target:{tabId},func:mygentPage,args:[state.origin,'',command]})
    if(!r?.result||r.result.error)throw Error(r?.result?.error||'Screen unavailable.')
    return r.result
  }
  const previous=v.frame
  v.frame=null
  state.snapshot=''
  await save(state)
  if(request.visual==='act'){
    if(!previous||previous.id!==request.frame||Date.now()>=previous.expiry)throw Error('Refresh the frame.')
    return page({action:'visualAct',id:previous.id,actions:request.actions,until:previous.expiry})
  }
  if(request.visual!=='frame'||request.target!==String(tabId))throw Error('Invalid screen target.')
  const owner=await tabs.get(state.owner)
  const tab=await tabs.get(tabId)
  if(owner.windowId!==tab.windowId || (!owner.active&&!tab.active))throw Error('Return to Mygent before capturing.')
  const check=async()=>{
    const active=await tabs.get(tabId)
    if(!active.active||active.windowId!==tab.windowId||active.url!==tab.url||active.status!=='complete'||Date.now()>=state.screenUntil)
      throw Error('The visible tab changed. Refresh the frame.')
  }
  const id=crypto.randomUUID()
  try{
    if(!tab.active)await tabs.update(tabId,{active:true})
    await check()
    await page({action:'visualFrame',id})
    await check()
    const url=await tabs.captureVisibleTab(tab.windowId,{format:'jpeg',quality:82})
    await check()
    await page({action:'visualCheck',id})
    if(!url?.startsWith('data:image/jpeg;base64,')||url.length>11000000)throw Error('Frame too large.')
    v.frame={id,expiry:Math.min(Date.now()+29000,state.screenUntil)}
    await save(state)
    return {id,url}
  }finally{
    if(!tab.active&&(await tabs.get(tabId).catch(()=>null))?.active)await tabs.update(state.owner,{active:true}).catch(()=>{})
  }
}
