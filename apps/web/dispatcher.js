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
  const sample=node('section')
  sample.append(node('strong','Try this in a new chat'),
    node('p','“Let DeepSeek inspect the files, then ask ChatGPT to analyze, improve and test the solution.”'),
    node('small','Named assignments work without GGUF. ChatGPT requires an active Codex CLI profile.'))
  dialog.append(sample)
  document.body.append(dialog)

  function draw(){
    picker.value=settings.model
    planning.checked=settings.planning
    recovery.checked=settings.recovery
    planning.disabled=recovery.disabled=!settings.model
    status.textContent=settings.model?'Selected as the dispatcher on this device.':
      picker.options.length>1?'Select an installed model.':'Install a model from the catalog first.'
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
      picker.replaceChildren(new Option('No local model',''))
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
    plan:(text,signal)=>planRequest(text,route,settings,signal),
    recover:info=>recoveryChoice(info,settings.recovery?settings.model:'')
  }
}
