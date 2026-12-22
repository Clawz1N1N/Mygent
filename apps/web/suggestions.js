// Ephemeral metadata. Only an explicitly accepted suggestion enters a draft.
export const nextRule = "\nFor an ordinary final prose response, if a useful next step follows naturally, append one last line starting with MYGENT_NEXT and one space followed by a short plain-text request in the user's voice and language (English in English work mode). Maximum 180 characters. This is an optional draft only. Never invent consent, credentials or permissions, request a risky action, or include a command or agent mention. Omit it for exact-format requests, code-only replies, handoffs, tool proposals and structured output. If keeping roles, place the suggestion immediately before MYGENT_KEEP_ROLES."

const marker="\nMYGENT_NEXT "
export function splitSuggestion(text){
  const trimmed=text.trimEnd(), i=trimmed.lastIndexOf(marker)
  if(i<0)return [text]
  const body=trimmed.slice(0,i).trimEnd()
  if(!body || /^\s*MYGENT_/m.test(body) || body.split("\x60\x60\x60").length%2===0 || body.split("~~~").length%2===0)return [text]
  const hint=trimmed.slice(i+marker.length).trim()
  if(!hint || [...hint].length>180 || /MYGENT_|[@\x60\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|^[/!${\[<\\]/u.test(hint))return [body]
  return [body,hint]
}

export function initSuggestions(input,button,current,placeholder){
  const drafts=new WeakMap()
  function visible(){
    if(!input.readOnly&&!input.value)return drafts.get(current())
  }
  function refresh(){
    const hint=visible()
    button.hidden=!hint
    if(hint){
      input.placeholder=hint
      button.setAttribute("aria-label",(document.documentElement.lang==="uk"?"Вставити чернетку. ":"Insert draft. ")+hint)
    }else if(button.hasAttribute("aria-label")){
      input.placeholder=placeholder()
      button.removeAttribute("aria-label")
    }
  }
  function set(text){
    if(text)drafts.set(current(),text)
    else drafts.delete(current())
    refresh()
  }
  function accept(){
    const text=visible()
    if(!text)return
    set()
    input.value=text
    input.focus()
    input.setSelectionRange(text.length,text.length)
    input.dispatchEvent(new Event("input",{bubbles:true}))
  }
  button.onclick=accept
  input.addEventListener("keydown",e=>{
    if(!visible()||e.repeat||e.isComposing||e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return
    if(e.key!=="Tab"&&e.key!=="Escape")return
    e.preventDefault()
    if(e.key==="Tab")accept()
    else set()
  })
  return {set,refresh}
}

// Hold only a potential trailer across split streaming chunks.
// The final render reconciles literal examples and incomplete prefixes.
export function proseStream(show){
  let pending=""
  return delta=>{
    pending+=delta
    if(pending.includes(marker))return
    const i=pending.lastIndexOf("\n")
    const split=i>=0&&marker.startsWith(pending.slice(i))?i:pending.length
    if(split)show(pending.slice(0,split))
    pending=pending.slice(split)
  }
}
