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
  const title=node('h2','Локальний диспетчер')
  title.id='dispatcherTitle'
  dialog.setAttribute('aria-labelledby',title.id)
  const head=node('div',null,'row')
  head.append(title,node('span',null,'push'),button('x','Закрити',()=>dialog.close()))
  const modelLabel=node('label','Модель GGUF на пристрої')
  const picker=node('select')
  modelLabel.append(picker)
  const status=node('small')
  status.setAttribute('role','status')
  const choose=node('button','Відкрити каталог моделей')
  choose.onclick=()=>{
    dialog.close()
    $('openCatalog').click()
  }
  dialog.append(head,node('p','Диспетчер планує роботу інших моделей. Вибір моделі для чату залишається без змін.'),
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
  const planning=toggle('planning','Пропонувати етапи роботи',
    'Для першого запиту нового чату модель бачить до 512 символів завдання без вкладень. Перед запуском ви перевірите етапи й одержувачів.')
  const recovery=toggle('recovery','Допомагати при збоях',
    'До початку відповіді модель може вибрати дозволений резерв, очікування в межах ліміту або зупинку. Вона бачить лише тип збою й доступні дії.')
  const sample=node('section')
  sample.append(node('strong','Спробуйте в новому чаті'),
    node('p','«Нехай API DeepSeek розбирає файли, а ChatGPT аналізує, доробляє й тестує».'),
    node('small','Явні доручення працюють і без GGUF. Для ChatGPT потрібен активний профіль Codex CLI.'))
  dialog.append(sample)
  document.body.append(dialog)

  function draw(){
    picker.value=settings.model
    planning.checked=settings.planning
    recovery.checked=settings.recovery
    planning.disabled=recovery.disabled=!settings.model
    status.textContent=settings.model?'Модель призначено диспетчером на цьому пристрої.':
      picker.options.length>1?'Виберіть завантажену модель.':'Спочатку встановіть модель із каталогу.'
    $('openDispatcher').dataset.active=String(!!settings.model&&(settings.planning||settings.recovery))
  }
  function save(next){
    settings=next
    draw()
    try{localStorage.setItem(storageKey,JSON.stringify(settings))}
    catch{status.textContent='Зміни діють до перезавантаження сторінки.'}
  }
  async function refresh(assign){
    const current=++revision
    picker.disabled=true
    try{
      const models=await localModels()
      if(current!==revision)return
      picker.replaceChildren(new Option('Без локальної моделі',''))
      for(const item of models)picker.add(new Option(item.label,item.id))
      if(assign&&models.some(m=>m.id===assign))save({model:assign,planning:true,recovery:true})
      else if(settings.model&&!models.some(m=>m.id===settings.model))save({model:'',planning:true,recovery:true})
      else draw()
      picker.disabled=!models.length
    }catch{
      if(current===revision)status.textContent='Не вдалося прочитати сховище моделей.'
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
