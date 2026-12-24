const api = globalThis.browser || chrome
const el = id => document.getElementById(id)
const status = document.querySelector('output')
const agents = []
const current = () => agents[el('chats').selectedIndex]
const tabRequest = (id, data) => api.tabs.sendMessage(id, data, {frameId:0})
const displayError = () => { status.textContent = 'Refresh Mygent and reopen this popup.' }
function draw() {
  const {ready, busy, draft, model, rune} = current().state
  el('state').textContent = !ready && !busy ? (rune ? 'Open a conversation in Mygent Rune.' : 'Loading Mygent…') :
    [model, busy ? 'Responding' : draft ? 'Draft in progress' : 'Ready'].filter(Boolean).join(' · ')
  for (const id of ['draft','send','message']) el(id).hidden = !ready || busy || draft
  el('stop').hidden = !busy
  el('browser').disabled = !ready
  el('message').value = ''
}
async function focus(tab) {
  await api.tabs.update(tab.id, {active:true})
  await api.windows.update(tab.windowId, {focused:true})
}
function bind(id, action) {
  el(id).onclick = async () => {
    el(id).disabled = true
    try { await action() } catch { displayError() }
    finally { el(id).disabled = false }
  }
}
async function init() {
  const tabs = await api.tabs.query({currentWindow:true})
  const active = tabs.find(tab => tab.active)
  const site = await api.runtime.sendMessage({op:'check', tab:active?.id})
  status.textContent = site.error || ''
  if (site.origin) {
    el('site').hidden = false
    el('origin').textContent = site.origin
    el('grant').textContent = site.granted ? 'Revoke access' : 'Allow site'
    el('visual').hidden = site.granted
    bind('grant', async () => {
      const result = await api.runtime.sendMessage({op:'toggle', tab:active.id, expected:site, screen:el('screen').checked})
      if (result.error) return void (status.textContent = result.error)
      if (result.granted) await focus({id:site.owner, windowId:active.windowId})
      window.close()
    })
  }
  const results = await Promise.all(tabs.map(async tab => {
    const state = await tabRequest(tab.id, {op:'state'}).catch(() => null)
    if (state?.instance) return {tab, state}
  }))
  agents.push(...results.filter(Boolean))
  if (!agents.length) {
    if (!site.origin && !site.error) status.textContent = 'Open Mygent in this window. Reload the page if it was open before installation.'
    return
  }
  el('agent').hidden = false
  for (const {tab, state} of agents) {
    el('chats').append(new Option(state.title, String(tab.id), false, tab.active || tab.id === site.owner))
  }
  el('chats').onchange = draw
  draw()
}
bind('open', async () => {
  if (current()) await focus(current().tab)
  else await api.tabs.create({url:'https://clawz1n1n.github.io/Mygent/'})
  window.close()
})
for (const op of ['draft','send','browser','stop']) bind(op, async () => {
  const {tab, state} = current()
  const text = el('message').value.trim()
  if (['draft','send'].includes(op) && !text) return void el('message').focus()
  const result = await tabRequest(tab.id, {op, ...state, text})
  if (!result?.ok) {
    status.textContent = result?.error || 'Unable to access Mygent.'
    if (state.rune) await focus(tab)
    return
  }
  await focus(tab)
  window.close()
})
init().catch(displayError)
