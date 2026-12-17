// Chrome serializes this function into the isolated world of the main frame.
// Access only rendered labels and text. Never read form values, storage or cookies.
function mygentPage(origin, snapshot, command) {
  const fail = error => ({error})
  const body = document.body
  if (!body || location.origin !== origin || location.protocol === 'blob:') return fail('The page changed.')
  const visible = el => el.checkVisibility({checkOpacity:true, checkVisibilityCSS:true}) &&
    !el.closest('[hidden],[inert],[aria-hidden=true]') && !!el.getClientRects().length
  const privateField = 'input[type=password],input[autocomplete*=password i],input[autocomplete*=one-time-code i],input[autocomplete*=cc- i]'
  for (const input of body.querySelectorAll(privateField)) {
    if (visible(input)) return fail('Use manual mode for sign-in, verification or payment.')
  }
  const clean = (s, max) => (s || '').slice(0, max * 2)
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, max)
  const selector = 'a[href],button,[role=button],input,textarea'
  const editable = 'input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox]'
  const sensitive = /pass(word|code)?|secret|token|api.?key|otp|one.time|verification|credit|card|cvv|cvc|pin\b|auth|login|user.?name|email|e-mail/i
  function control(el) {
    if (!(el instanceof HTMLElement) || !el.isConnected || !el.matches(selector) ||
      el.matches(':disabled,[aria-disabled=true]') || el.isContentEditable || !visible(el)) return
    if (el.matches('input,textarea')) {
      if (el.readOnly || !['text','search','textarea'].includes(el.type)) return
      const label = clean(el.getAttribute('aria-label') || el.labels?.[0]?.innerText || el.placeholder || el.title, 100)
      if (!label || sensitive.test([label, el.id, el.name, el.autocomplete].join(' '))) return
      return {kind:'type', label}
    }
    if (el.matches('a') && (!/^https?:$/.test(el.protocol) || el.hasAttribute('download') || el.target && el.target !== '_self')) return
    if (el.querySelector(editable)) return
    const label = clean(el.innerText || el.getAttribute('aria-label') || el.title || el.querySelector('img')?.alt, 100)
    const link = el instanceof HTMLAnchorElement && el.origin === origin &&
      !el.hasAttribute('target') && !document.querySelector('base[target]') &&
      !el.hasAttribute('onclick') && !el.hasAttribute('ping') && !el.hasAttribute('role')
    if (label) return {kind:'click', label, ...(link ? {link:true} : {})}
  }

  const {action, target, direction, text} = command
  const last = globalThis.mygentControls
  delete globalThis.mygentControls
  if (action === 'scroll') {
    window.scrollBy({top:(direction === 'down' ? 1 : -1) * innerHeight * 0.8, behavior:'instant'})
    return {}
  }
  if (action === 'type' || action === 'click') {
    const record = last?.get(target)
    const el = record?.element.deref()
    const info = control(el)
    if (!info || info.kind !== action || info.label !== record.label ||
        info.link !== record.link || el.href !== record.href || location.href !== record.page) {
      return fail('This control changed. Take a fresh snapshot.')
    }
    el.scrollIntoView({block:'center', inline:'nearest', behavior:'instant'})
    const box = el.getBoundingClientRect()
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    if (!hit || !el.contains(hit)) return fail('Another element covers this control. Check the tab.')
    if (action === 'click') el.click()
    else {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text)
      el.dispatchEvent(new InputEvent('input', {bubbles:true, inputType:'insertText', data:text}))
      el.dispatchEvent(new Event('change', {bubbles:true}))
    }
    return {}
  }
  if (action !== 'snapshot') return fail('Unsupported action.')
  const controls = []
  const refs = globalThis.mygentControls = new Map()
  const page = location.href
  let excerpt = ''
  const nodes = document.createTreeWalker(body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      if (node.nodeType === Node.ELEMENT_NODE &&
        node.matches('script,style,noscript,template,iframe,svg,select,[contenteditable]:not([contenteditable=false]),[role=textbox],[hidden],[inert],[aria-hidden=true]')) {
        return NodeFilter.FILTER_REJECT
      }
      return NodeFilter.FILTER_ACCEPT
    }
  })
  for (let n = 0; n < 6000 && nodes.nextNode(); n++) {
    const node = nodes.currentNode
    if (node.nodeType === Node.TEXT_NODE) {
      if (excerpt.length >= 5000 || node.parentElement.closest(editable)) continue
      const line = clean(node.textContent, 500)
      if (line && visible(node.parentElement)) excerpt += line + '\n'
    } else if (controls.length < 60) {
      const info = control(node)
      if (!info) continue
      const id = snapshot + '-' + controls.length
      refs.set(id, {element:new WeakRef(node), label:info.label, link:info.link, href:node.href, page})
      controls.push({id, ...info})
    }
  }
  return {title:clean(document.title, 120), text:excerpt.slice(0, 5000).trim(), controls}
}
