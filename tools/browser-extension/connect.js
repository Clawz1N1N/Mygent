// Only the public web client can act as the controller. No local desktop hosts.
const controllerPaths = ['/Mygent/', '/Mygent/index.html', '/Mygent/rune.html']
if (window === window.top && location.origin === 'https://clawz1n1n.github.io' &&
    controllerPaths.includes(location.pathname)) {
  const api = globalThis.browser || chrome
  const origin = location.origin
  const instance = crypto.randomUUID()
  const valid = () => location.origin === origin && controllerPaths.includes(location.pathname)
  addEventListener('message', async event => {
    const data = event.data
    if (!valid() || event.source !== window || event.origin !== origin || data?.source !== 'mygent-browser' ||
        typeof data.id !== 'string' || !/^[\w-]{1,80}$/.test(data.id)) return
    const {id, action, url, target, text, direction} = data
    let response
    try {
      response = await api.runtime.sendMessage({action, url, target, text, direction, document:instance})
    } catch {
      response = {ok:false, error:'Reload Mygent to reconnect the extension.'}
    }
    if (valid()) window.postMessage({source:'mygent-browser-result', id, ...response}, origin)
  })

  // This protocol is separate from DOM automation. Only the extension popup
  // can opt a dedicated target into screen mode.
  let expiry
  function screen(until) {
    clearTimeout(expiry)
    const active = until > Date.now()
    document.documentElement.toggleAttribute('data-mygent-tab', active)
    if (active) expiry = setTimeout(() => screen(0), until - Date.now())
    window.dispatchEvent(new Event('mygent-tab-connected'))
  }
  addEventListener('message', async event => {
    if (!valid() || event.source !== window || event.origin !== origin) return
    const {mygentTab, op, data} = event.data || {}
    if (typeof mygentTab !== 'string' || !/^[\w-]{1,80}$/.test(mygentTab) ||
        !['start','frame','act','stop'].includes(op) || !data) return
    const {session,target,frame,actions,consent} = data
    let reply
    try {
      const result = await api.runtime.sendMessage({visual:op, document:instance, session,target,frame,actions,consent})
      reply = result?.ok ? {result:result.result} : {error:result?.error || 'Screen unavailable.'}
    } catch { reply = {error:'Reload Mygent to reconnect the extension.'} }
    if (valid()) window.postMessage({mygentReply:mygentTab,...reply}, origin)
  })

  // Toolbar actions are never accepted through the page's postMessage channel.
  api.runtime.onMessage.addListener((request, sender, reply) => {
    if (sender.id === api.runtime.id && !sender.tab && request.op === 'screenGrant' && valid()) {
      screen(request.until)
      return void reply({ok:true})
    }
    if (sender.id !== api.runtime.id || sender.url !== api.runtime.getURL('popup.html') || !valid()) return
    if (location.pathname === '/Mygent/rune.html') {
      if (!['state','draft','send','stop','browser'].includes(request.op) ||
          request.op !== 'state' && request.instance !== instance)
        return void reply({error:'Review Mygent Rune and reopen the popup.'})
      const id = crypto.randomUUID()
      const finish = result => {
        clearTimeout(timer)
        window.removeEventListener('mygent-rune-answer', receive)
        if (!valid()) return reply({error:'Mygent navigated. Reopen the popup.'})
        reply(request.op === 'state' ? {title:'Mygent · Rune', ready:false, ...result, rune:true, instance} : result)
      }
      const receive = event => {
        if (typeof event.detail !== 'string') return
        let data
        try { data = JSON.parse(event.detail) } catch { return }
        if (data?.id === id) finish(data.result)
      }
      const timer = setTimeout(() => finish({error:'Check the chat in Rune before retrying.'}), 2400)
      window.addEventListener('mygent-rune-answer', receive)
      const detail = JSON.stringify({id,op:request.op,ticket:request.ticket,text:request.text})
      window.dispatchEvent(new CustomEvent('mygent-rune-command',{detail}))
      return true
    }
    const get = id => document.getElementById(id)
    const prompt = get('prompt'), composer = get('composer'), send = get('send')
    const ready = Boolean(prompt && send && composer && get('browser'))
    const state = {instance, ready, title:get('title')?.textContent.slice(0,100) || 'Mygent',
      busy:!!prompt?.readOnly, draft:!!prompt?.value.trim(), model:get('model')?.selectedOptions[0]?.textContent?.slice(0,100)}
    if (request.op === 'state') return void reply(state)
    if (!ready || request.instance !== instance || request.title !== state.title || request.model !== state.model ||
        document.querySelector('dialog[open]')) return void reply({error:'Review the current Mygent window first.'})
    if (request.op === 'stop') {
      if (!state.busy) return void reply({error:'No active chat request.'})
      send.click()
    } else if (request.op === 'browser') {
      get('browser').click()
    } else if (request.op === 'draft' || request.op === 'send') {
      if (state.busy || state.draft || typeof request.text !== 'string' || !request.text.trim() ||
          request.text.length > 4000) return void reply({error:'Finish the current draft or request in Mygent.'})
      // Let the normal form handle provider selection, permissions and review.
      prompt.value = request.text
      prompt.dispatchEvent(new Event('input', {bubbles:true}))
      if (request.op === 'send') composer.requestSubmit()
      else prompt.focus()
    } else return void reply({error:'Unsupported toolbar action.'})
    reply({ok:true})
  })
}
