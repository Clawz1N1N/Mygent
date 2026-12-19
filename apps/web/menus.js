import {$,icon,node} from './ui.js'
import {providerMark} from './oauth.js'
import {presets,isSubscription} from './providers.js'

const providers=new Map(presets.map(p=>[p.id,p]))
const uk=()=>document.documentElement.lang==='uk'
const tr=(en,ua)=>uk()?ua:en
const hints={
  ask:['Review each workspace action and command result.','Перевіряти кожну дію й результат команди.'],
  risky:['Allow reads. Review changes and sensitive actions.','Дозволити читання. Підтверджувати зміни та чутливі дії.'],
  full:['Also allow new files. Confirm overwrites, moves and deletions.','Також дозволити створення файлів. Підтверджувати заміну, переміщення та видалення.'],
  chat:['Talk to the selected model.','Розмова з вибраною моделлю.'],
  agent:['Inspect attachments and propose workspace edits.','Аналізувати вкладення та пропонувати зміни у проєкті.'],
  team:['Pass work between selected models in order.','Передавати завдання між моделями по черзі.'],
  parallel:['Ask several models at the same time.','Звернутися до кількох моделей одночасно.'],
  screen:['Review a screen capture before sharing it.','Переглянути знімок перед надсиланням.'],
  plugin:['Create and review a new plugin.','Створити й перевірити плагін.'],
  local:['Run a local command.','Запустити локальну команду.']
}
function entries(select,route){
  const accounts=new Map(select.id==='model'?route?.accounts?.().map(a=>[a.id,a]):[])
  return [...select.options].flatMap(option=>{
    if(option.disabled||option.hidden||!option.value)return []
    const account=accounts.get(option.value)
    let title=option.text,detail=''
    if(account){
      const preset=providers.get(account.provider)
      const provider=preset?.label||account.provider
      const type=isSubscription(account.provider)?tr('Subscription','Підписка'):
        ['browser','local-hf'].includes(account.provider)?tr('Local','Локально'):'API'
      title=isSubscription(account.provider)&&account.model===preset?.model?tr('Automatic','Автоматично'):account.model
      detail=[provider,type,account.label===provider?'':account.label].filter(Boolean).join(' · ')
    }else if(hints[option.value])detail=tr(...hints[option.value])
    return [{option,title,detail,provider:account?.provider}]
  })
}

// Keep the existing selects as the sole source of form state. Replacing the
// selected option fires the same events as a native selection.
export function mountMenus(route){
  if(!$('composer')||$('composerChoices'))return
  const css=node('link')
  css.rel='stylesheet'
  css.href=new URL('./menus.css',import.meta.url).href
  document.head.append(css)
  const popup=node('section'),header=node('div'),search=node('input'),list=node('div'),empty=node('div')
  popup.id='composerChoices'
  popup.hidden=true
  popup.setAttribute('role','dialog')
  search.type='text'
  search.autocomplete='off'
  search.spellcheck=false
  search.setAttribute('role','combobox')
  search.setAttribute('aria-autocomplete','list')
  search.setAttribute('aria-controls','composerOptions')
  search.setAttribute('aria-expanded','true')
  icon(header,'search')
  header.append(search)
  list.id='composerOptions'
  list.setAttribute('role','listbox')
  empty.setAttribute('role','status')
  popup.append(header,list,empty)
  document.body.append(popup)
  let current,rows=[],active=-1
  function place(){
    if(!current)return
    const {trigger}=current
    const rect=trigger.getBoundingClientRect()
    const viewport=window.visualViewport
    const left=(viewport?.offsetLeft||0)+8,top=(viewport?.offsetTop||0)+8
    const right=left+(viewport?.width||innerWidth)-16,bottom=top+(viewport?.height||innerHeight)-16
    const above=Math.min(bottom,rect.top-7)-top,below=bottom-Math.max(top,rect.bottom+7)
    const detached=Math.max(above,below)<175
    const up=above>=below
    popup.dataset.up=String(up)
    popup.style.maxWidth=Math.max(0,right-left)+'px'
    popup.style.maxHeight=(detached?bottom-top:Math.max(above,below))+'px'
    const x=rect.left+(rect.width-popup.offsetWidth)/2
    popup.style.left=Math.max(left,Math.min(x,right-popup.offsetWidth))+'px'
    popup.style.top=(detached?top:up?above+top-popup.offsetHeight:bottom-below)+'px'
  }
  function close(restore=false){
    if(!current)return
    const {trigger}=current
    current=null
    trigger.setAttribute('aria-expanded','false')
    popup.hidden=true
    if(restore)trigger.focus({preventScroll:true})
  }
  function highlight(index,scroll=true){
    list.children[active]?.classList.remove('highlight')
    active=index
    const target=list.children[index]
    if(!target){search.removeAttribute('aria-activedescendant');return}
    target.classList.add('highlight')
    search.setAttribute('aria-activedescendant',target.id)
    if(scroll){
      const bounds=target.getBoundingClientRect(),frame=list.getBoundingClientRect()
      if(bounds.top<frame.top)list.scrollTop+=bounds.top-frame.top
      else if(bounds.bottom>frame.bottom)list.scrollTop+=bounds.bottom-frame.bottom
    }
  }
  function choose(i){
    if(!current||!rows[i])return
    const {select}=current,{option}=rows[i]
    if(select.disabled||select.hidden||option.disabled||!select.contains(option))return close()
    close(true)
    if(option.selected)return
    select.value=option.value
    select.dispatchEvent(new Event('input',{bubbles:true}))
    select.dispatchEvent(new Event('change',{bubbles:true}))
  }
  function render(){
    if(!current)return
    const terms=search.value.toLocaleLowerCase().trim().split(/\s+/)
    rows=entries(current.select,route).filter(({title,detail})=>{
      const value=(title+' '+detail).toLocaleLowerCase()
      return terms.every(t=>value.includes(t))
    })
    list.replaceChildren(...rows.map(({option,title,detail,provider},i)=>{
      const row=node('div'),text=node('span')
      row.id='composerOption-'+i
      row.setAttribute('role','option')
      row.setAttribute('aria-selected',String(option.selected))
      if(provider)row.append(providerMark(provider))
      text.append(node('span',title))
      if(detail)text.append(node('small',detail))
      row.append(text)
      if(option.selected)row.append(node('span','✓','choiceCheck'))
      row.onpointermove=e=>{if(e.pointerType==='mouse'&&active!==i)highlight(i,false)}
      row.onmousedown=e=>e.preventDefault()
      row.onclick=()=>choose(i)
      return row
    }))
    empty.textContent=tr('No matches','Збігів немає')
    empty.hidden=!!rows.length
    place()
    highlight(Math.max(0,rows.findIndex(r=>r.option.selected)))
  }
  function open(control){
    if(control===current)return close(true)
    close()
    const {select,trigger}=control
    current=control
    const name=select.getAttribute('aria-label')
    for(const el of [popup,list,search])el.setAttribute('aria-label',name)
    search.value=''
    search.placeholder=select.id==='model'?tr('Find a model, account or provider','Модель, акаунт або провайдер'):name
    trigger.setAttribute('aria-expanded','true')
    popup.hidden=false
    render()
    search.focus({preventScroll:true})
  }
  search.oninput=render
  search.onkeydown=e=>{
    if(e.isComposing)return
    if(e.key==='Tab'){close(true);return}
    if(!['ArrowDown','ArrowUp','Enter','Escape'].includes(e.key))return
    e.preventDefault()
    e.stopPropagation()
    if(e.key==='Escape')return close(true)
    if(e.key==='Enter')return choose(active)
    if(rows.length)highlight((active+(e.key==='ArrowDown'?1:-1)+rows.length)%rows.length)
  }
  const outside=e=>{
    if(current&&!popup.contains(e.target)&&!current.trigger.contains(e.target))close()
  }
  document.addEventListener('pointerdown',outside,true)
  document.addEventListener('focusin',outside,true)
  window.addEventListener('resize',place)
  window.visualViewport?.addEventListener('resize',place)
  window.visualViewport?.addEventListener('scroll',place)
  for(const id of ['permissions','mode','model','effort']){
    const select=$(id)
    const original=select.closest('label')||select
    const trigger=node('button',null,'choiceTrigger'),caption=node('span')
    const control={trigger,select}
    trigger.type='button'
    trigger.dataset.select=id
    trigger.setAttribute('aria-haspopup','dialog')
    trigger.setAttribute('aria-controls',popup.id)
    trigger.setAttribute('aria-expanded','false')
    const image={permissions:'shield',mode:'route',model:'box'}[id]
    if(image)icon(trigger,image)
    const arrow=node('span',null,'choiceArrow')
    icon(arrow,'down')
    trigger.append(caption,arrow)
    trigger.onclick=()=>open(control)
    trigger.onkeydown=e=>{
      if(['ArrowDown','ArrowUp'].includes(e.key)){
        e.preventDefault()
        open(control)
      }
    }
    const sync=()=>{
      trigger.hidden=select.hidden
      trigger.disabled=select.disabled
      const option=select.selectedOptions[0]
      const title=id==='model'?$('choice').textContent:option?.text
      const name=select.getAttribute('aria-label')
      caption.textContent=title||name
      const description=id==='model'?option?.text:title
      trigger.setAttribute('aria-label',[...new Set([name,description].filter(Boolean))].join(' · '))
      trigger.title=select.title||description||name
      trigger.dataset.access=id==='permissions'?select.value:''
      if(current===control){
        if(trigger.hidden||trigger.disabled)close()
        else render()
      }
    }
    original.before(trigger)
    original.classList.add('choiceSource')
    select.tabIndex=-1
    select.setAttribute('aria-hidden','true')
    new MutationObserver(sync).observe(original,{childList:true,subtree:true,attributes:true,characterData:true})
    select.addEventListener('change',sync)
    sync()
  }
}
