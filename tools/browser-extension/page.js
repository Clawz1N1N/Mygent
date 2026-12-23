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
  if(action.startsWith('visual')){
    const viewport=()=>[location.href,innerWidth,innerHeight,devicePixelRatio,scrollX,scrollY].join('|')
    if(action==='visualFrame'){
      const controls=new Map()
      for(const el of body.querySelectorAll(selector)){
        if(controls.size>=500)break
        const info=control(el)
        if(info)controls.set(el,JSON.stringify([info,el.href]))
      }
      globalThis.mygentView={id:command.id,view:viewport(),controls}
      return {}
    }
    const frame=globalThis.mygentView
    if(!frame||frame.id!==command.id||frame.view!==viewport())return fail('Page changed. Refresh the frame.')
    if(action==='visualCheck')return {}
    delete globalThis.mygentView
    const batch=command.actions
    if(action!=='visualAct'||!Array.isArray(batch)||!batch.length||batch.length>8)return fail('Choose up to eight actions.')
    const plan=[]
    let field=null
    for(const a of batch){
      if(a?.type==='text'&&field&&typeof a.text==='string'&&a.text.length>0&&a.text.length<=512&&!/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(a.text)){
        plan.push({...field,text:a.text});field=null;continue
      }
      field=null
      if(!Number.isInteger(a?.x)||!Number.isInteger(a.y)||a.x<0||a.y<0)return fail('Use a left click, click then text, or scroll.')
      const x=a.x/devicePixelRatio,y=a.y/devicePixelRatio
      if(x>=innerWidth||y>=innerHeight)return fail('Point is outside this frame.')
      if(a.type==='scroll'&&a===batch.at(-1)&&Number.isInteger(a.dy)&&a.dy&&Math.abs(a.dy)<=10){
        plan.push({dy:a.dy});continue
      }
      const el=document.elementFromPoint(x,y)?.closest(selector)
      if(a.type!=='click'||(a.button??'left')!=='left'||(a.count??1)!==1||!frame.controls.has(el))return fail('Use a single left click on a visible control or scroll last.')
      const item={el,x,y}
      plan.push(item)
      if(control(el)?.kind==='type')field=item
    }
    let sent=0
    for(const {el,x,y,dy,text} of plan){
      if(viewport()!==frame.view||Date.now()>=command.until)return fail('Page changed. Actions sent: '+sent)
      if(dy){window.scrollBy({top:dy*100,behavior:'instant'});continue}
      const info=control(el)
      if(!info||frame.controls.get(el)!==JSON.stringify([info,el.href])||!el.contains(document.elementFromPoint(x,y)))
        return fail('Control changed. Actions sent: '+sent)
      if(text){
        if(info.kind!=='type'||document.activeElement!==el)return fail('Input changed. Check the tab.')
        const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype
        Object.getOwnPropertyDescriptor(proto,'value').set.call(el,text)
        el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:text}))
        el.dispatchEvent(new Event('change',{bubbles:true}))
      }else if(info.kind==='type')el.focus({preventScroll:true})
      else el.click()
      sent++
    }
    return {}
  }
  const last = globalThis.mygentControls
  delete globalThis.mygentControls
  if (action === 'scroll') {
    if (last?.page !== location.href || last.x !== scrollX || last.y !== scrollY)
      return fail('The page moved. Take a fresh snapshot.')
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
  Object.assign(refs, {page, x:scrollX, y:scrollY})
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
