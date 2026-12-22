import {$,node,button} from './ui.js'
import {localModels} from './engine.js'
import {planRequest,recoveryChoice} from './dispatcher-core.js'

const storageKey='mygent.dispatcher.v1'
function preferences(){
  try{
    const value=JSON.parse(localStorage.getItem(storageKey))
    if(/^gguf:[a-f0-9]{64}$/.test(value?.model))
      return {model:value.model,planning:value.planning!==false,recovery:value.recovery!==false}
  }catch{}
  return {model:'',planning:true,recovery:true}
}

export function initDispatcher(route){
  let settings=preferences(),revision=0
  const dialog=node('dialog')
  dialog.id='dispatcherDialog'
  const title=node('h2','Local dispatcher')
  title.id='dispatcherTitle'
  dialog.setAttribute('aria-labelledby',title.id)
  const head=node('div',null,'row')
  head.append(title,node('span',null,'push'),button('x','Close',()=>dialog.close()))
  const modelLabel=node('label','On-device GGUF model')
  const picker=node('select')
  modelLabel.append(picker)
  const status=node('small')
  status.setAttribute('role','status')
  const choose=node('button','Open model catalog')
  choose.onclick=()=>{
    dialog.close()
    $('openCatalog').click()
  }
  dialog.append(head,node('p','The dispatcher plans tasks for other models. Your chat model stays selected.'),
    modelLabel,status,choose)
  function toggle(key,label,detail){
    const field=node('label',null,'row')
    const checkbox=node('input')
    checkbox.type='checkbox'
    checkbox.onchange=()=>save({...settings,[key]:checkbox.checked})
    field.append(checkbox,node('strong',label))
    dialog.append(field,node('small',detail))
    return checkbox
  }
  const planning=toggle('planning','Suggest task stages',
    'The model sees up to 512 characters of the first request in a new chat, excluding attachments. Review stages and recipients before running the plan.')
  const recovery=toggle('recovery','Help with interruptions',
    'Before a reply begins, the model can choose an approved backup, wait within the configured limit or stop. It sees only the error category and available options.')
  const uk=()=>document.documentElement.lang==='uk'
  const load=node('button')
  dialog.append(load)
  function importer(el,assistant){
    if(!el)return
    el.onclick=()=>{
      const input=node('input')
      input.type='file'
      input.accept='.gguf'
      input.onchange=async()=>{
        if(!input.files[0])return
        el.disabled=true
        try{
          const {importGGUF}=await import('./engine.js')
          const id=await importGGUF(input.files[0],p=>el.textContent=Math.round(p*100)+'%')
          if(assistant)await refresh(id)
        }catch(e){alert(e.message)}
        finally{el.disabled=false;translate()}
      }
      input.click()
    }
  }
  importer(load,true)
  importer($('loadLocal'),false)
  function translate(){
    const ua=uk()
    $('openDispatcher').textContent=ua?'Допоміжна модель':'Assistant model'
    title.textContent=ua?'Локальна допоміжна модель':'Local assistant model'
    modelLabel.firstChild.textContent=ua?'Модель GGUF на пристрої':'On-device GGUF model'
    choose.textContent=ua?'Каталог Hugging Face':'Hugging Face catalog'
    load.textContent=ua?'Імпортувати GGUF':'Import GGUF'
    if($('loadLocal'))$('loadLocal').textContent=load.textContent
    dialog.querySelector('p').textContent=ua?'Помічник розподіляє роботу й допомагає у разі помилок. Відповідь генерують обрані моделі чату.':'The assistant assigns work and handles interruptions. Your chat models write the reply.'
    for(const [el,name,description] of [
      [planning,ua?'Планувати етапи':'Plan task stages',ua?'Для планування використовуються перші 512 символів нового запиту без вкладень. Ви підтверджуєте розподіл.':'Plans use up to 512 characters of the first request without attachments. Review assignments before running.'],
      [recovery,ua?'Допомагати в разі збоїв':'Handle interruptions',ua?'Модель бачить категорію помилки та дозволені дії. Може запропонувати резерв, очікування або зупинку.':'Only the error category and available actions are shared. The assistant can choose an approved reserve, wait or stop.']
    ]){
      el.nextElementSibling.textContent=name
      el.parentNode.nextElementSibling.textContent=description
    }
    if(picker.options.length)picker.options[0].text=ua?'Модель не вибрано':'No local model'
    draw()
  }
  window.addEventListener('mygent:language',translate)
  translate()
  document.body.append(dialog)

  function draw(){
    picker.value=settings.model
    planning.checked=settings.planning
    recovery.checked=settings.recovery
    planning.disabled=recovery.disabled=!settings.model
    status.textContent=settings.model?'Selected as the dispatcher on this device.':
      picker.options.length>1?'Select an installed model.':'Install a model from the catalog first.'
    if(uk())status.textContent=settings.model?'Вибрано для керування на цьому пристрої.':picker.options.length>1?'Оберіть установлену модель.':'Завантажте модель із каталогу або з файла.'
    $('openDispatcher').dataset.active=String(!!settings.model&&(settings.planning||settings.recovery))
  }
  function save(next){
    settings=next
    draw()
    try{localStorage.setItem(storageKey,JSON.stringify(settings))}
    catch{status.textContent='Changes apply until reload.'}
  }
  async function refresh(assign){
    const current=++revision
    picker.disabled=true
    try{
      const models=await localModels()
      if(current!==revision)return
      picker.replaceChildren(new Option(uk()?'Модель не вибрано':'No local model',''))
      for(const item of models)picker.add(new Option(item.label,item.id))
      if(assign&&models.some(m=>m.id===assign))save({model:assign,planning:true,recovery:true})
      else if(settings.model&&!models.some(m=>m.id===settings.model))save({model:'',planning:true,recovery:true})
      else draw()
      picker.disabled=!models.length
    }catch{
      if(current===revision)status.textContent='Could not read model storage.'
    }
  }
  picker.onchange=()=>save({...settings,model:picker.value})
  function open(assign){
    document.body.classList.remove('open')
    if(!dialog.open)dialog.showModal()
    return refresh(assign)
  }
  $('openDispatcher').onclick=()=>open()
  window.addEventListener('mygent:dispatcher-model',event=>open(event.detail?.model))
  window.addEventListener('mygent-models',()=>refresh())
  if(settings.model)refresh()
  return {
    open:()=>open(),
    settings:()=>({...settings}),
    // Before translation and recipient review, only parse explicit routes.
    plan:(text,signal,explicitOnly)=>planRequest(text,route,explicitOnly?{...settings,planning:false}:settings,signal),
    recover:info=>recoveryChoice(info,settings.recovery?settings.model:'')
  }
}
