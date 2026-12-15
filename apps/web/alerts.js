// Local settings live in this page only. Neither the conversation nor error
// details are included in external notifications.
let os=false,telegram=null,helper=false,model='',pending
const generic='Mygent · Завдання призупинено. Відкрийте застосунок.'
export async function telegramAlert({token,recipient},send=fetch){
  if(!/^\d+:[\w-]{24,128}$/.test(token)||! /^-?\d{1,20}$/.test(recipient))
    throw Error('Перевірте формат токена й числовий ID чату')
  try{
    const r=await send('https://api.telegram.org/bot'+token+'/sendMessage',{
      method:'POST',body:new URLSearchParams({chat_id:recipient,text:generic}),
      credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',signal:AbortSignal.timeout(10000)
    })
    if(!r.ok||!(await r.json()).ok)throw Error()
  }catch{throw Error('Немає підтвердження від Telegram. Повтор автоматично не виконується.')}
}
export async function alertFailure(){
  const notes=[]
  if(os){
    try{
      const reg=await navigator.serviceWorker?.getRegistration()
      if(reg)await reg.showNotification('Mygent',{body:generic,tag:'mygent-pause'})
      else new Notification('Mygent',{body:generic,tag:'mygent-pause'})
    }catch{notes.push('Системне сповіщення недоступне.')}
  }
  if(telegram){
    try{await telegramAlert(telegram)}catch(e){notes.push(e.message)}
  }
  return notes.join(' ')
}
const options={quota:'Перевірте доступний резерв і час оновлення квоти.',
  authentication:'Перевірте авторизацію у профілі.',denied:'Перевірте дозволи сервісу.',
  network:'Перевірте зв’язок і CORS сервісу.',unknown:'Перевірте останню дію перед повторним запуском.'}
function classify(reason){
  return /429|квот/i.test(reason)?'quota':/401|ключ/i.test(reason)?'authentication':
    /403|доступ/i.test(reason)?'denied':/мереж|CORS/i.test(reason)?'network':'unknown'
}

// Deliberately no action executor. Only an incident label reaches the selected local model.
export async function ggufAdvice(reason,id,generate,signal){
  const category=classify(reason)
  const fallback=options[category]
  if(signal.aborted||!/^gguf:[a-f0-9]{64}$/.test(id))return fallback
  const advice={
    wait:'Зачекайте на поновлення квоти.',
    offline:'Можна вручну вибрати встановлену модель для роботи без мережі.',
    profile:'Відкрийте налаштування профілю й перевірте доступ.',
    review:'Перевірте, чи виконано запит, перш ніж повторювати його.'
  }
  const allowed={quota:['wait','offline'],network:['offline','review'],
    authentication:['profile','offline'],denied:['profile','offline'],unknown:['review']}[category]
  let cancel
  try{
    const cancelled=new Promise(resolve=>{cancel=()=>resolve('');signal.addEventListener('abort',cancel,{once:true})})
    const reply=await Promise.race([cancelled,generate({
      model:id,signal,maxTokens:8,
      messages:[{role:'user',content:'Incident '+category+'. Recommend one next step. Return only one word from '+allowed.join(', ')+'.'}]
    })])
    const action=reply.trim().toLowerCase()
    return !signal.aborted&&allowed.includes(action)?advice[action]+' '+fallback:fallback
  }catch{return fallback}
  finally{signal.removeEventListener('abort',cancel)}
}
export async function localAdvice(reason){
  if(!helper)return ''
  const category=classify(reason)
  if(model){
    pending?.abort()
    const request=pending=new AbortController()
    const timer=setTimeout(()=>request.abort(),6500)
    try{
      const run=async args=>(await import('./engine.js')).localGenerate(args)
      const reply=await ggufAdvice(reason,model,run,request.signal)
      return helper&&pending===request?reply:''
    }catch{return options[category]}
    finally{clearTimeout(timer);if(pending===request)pending=null}
  }
  const api=globalThis.LanguageModel
  if(!api)return options[category]
  let session
  try{
    const signal=AbortSignal.timeout(3500)
    if(await api.availability()!=='available')return options[category]
    session=await api.create({signal})
    const action=await session.prompt('Classify the incident '+category+'. Return only wait for quota, or notify for all others. Do not take actions.',{signal})
    if(action.trim()==='wait'&&category==='quota')return 'Зачекайте на поновлення квоти. '+options[category]
  }catch{}finally{session?.destroy()}
  return options[category]
}
export function alertsPanel({box,button,field,report,finish}){
  const help=field('Локальний помічник при збої','checkbox')
  const chooser=field('Модель для поради · без автоматичних дій','select')
  chooser.add(new Option('Модель браузера, якщо доступна',''))
  chooser.disabled=true
  async function refresh(){
    if(!helper)return
    try{
      const {localModels}=await import('./engine.js')
      const list=await localModels()
      if(!helper)return
      chooser.length=1
      for(const item of list)chooser.add(new Option(item.label,item.id))
      if(model&&!list.some(item=>item.id===model)){
        help.checked=false
        help.onchange()
        report('Модель видалено. Локального помічника вимкнено.')
      }
      chooser.value=model
    }catch{report('Не вдалося прочитати список локальних моделей.')}
  }
  help.onchange=()=>{
    helper=help.checked
    chooser.disabled=!helper
    if(helper)refresh()
    else{pending?.abort();model=chooser.value=''}
  }
  chooser.onchange=()=>{pending?.abort();model=chooser.value}
  window.addEventListener('mygent-models',refresh)
  button('Системні повідомлення',async()=>{
    if(!globalThis.Notification)throw Error('Цей пристрій не підтримує вебсповіщення')
    os=!os&&await Notification.requestPermission()==='granted'
    report(os?'Системні повідомлення активні':'Системні повідомлення вимкнені')
  })
  const id=field('Telegram · числовий ID одержувача')
  const secret=field('Токен власного бота','password')
  button('Увімкнути Telegram до перезапуску',()=>{
    const token=secret.value.trim(),recipient=id.value.trim()
    secret.value=''
    if(!/^\d+:[\w-]{24,128}$/.test(token)||! /^-?\d{1,20}$/.test(recipient))throw Error('Перевірте токен та ID')
    if(!confirm('Надсилати повідомлення про помилки запитів до моделей через Telegram у чат '+recipient+'? Текст розмови не передається.'))return
    telegram={token,recipient}
    report('Сповіщення для чату '+recipient+' увімкнено')
  })
  button('Вимкнути Telegram',()=>{telegram=null;secret.value='';report('Telegram вимкнено')})
  box.parentElement.addEventListener('hide-hub',()=>{secret.value=''})
  finish()
}
