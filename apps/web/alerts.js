// Local settings live in this page only. Neither the conversation nor error
// details are included in external notifications.
let os=false,telegram=null,helper=false,model='',pending
const generic='Mygent · Task paused. Open the app.'
export async function telegramAlert({token,recipient},send=fetch){
  if(!/^\d+:[\w-]{24,128}$/.test(token)||! /^-?\d{1,20}$/.test(recipient))
    throw Error('Check the bot token and numeric chat ID')
  try{
    const r=await send('https://api.telegram.org/bot'+token+'/sendMessage',{
      method:'POST',body:new URLSearchParams({chat_id:recipient,text:generic}),
      credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',signal:AbortSignal.timeout(10000)
    })
    if(!r.ok||!(await r.json()).ok)throw Error()
  }catch{throw Error('Telegram did not confirm delivery. No automatic retry.')}
}
export async function alertFailure(){
  const notes=[]
  if(os){
    try{
      const reg=await navigator.serviceWorker?.getRegistration()
      if(reg)await reg.showNotification('Mygent',{body:generic,tag:'mygent-pause'})
      else new Notification('Mygent',{body:generic,tag:'mygent-pause'})
    }catch{notes.push('System notification unavailable.')}
  }
  if(telegram){
    try{await telegramAlert(telegram)}catch(e){notes.push(e.message)}
  }
  return notes.join(' ')
}
const options={quota:'Check your backup profiles and quota reset time.',
  authentication:'Check your profile sign-in.',denied:'Check service permissions.',
  network:'Check the connection and service CORS settings.',unknown:'Check the last action before restarting.'}
function classify(reason){
  return /429|quota|квот/i.test(reason)?'quota':/401|api key|ключ/i.test(reason)?'authentication':
    /403|denied|доступ/i.test(reason)?'denied':/network|мереж|CORS/i.test(reason)?'network':'unknown'
}

// Deliberately no action executor. Only an incident label reaches the selected local model.
export async function ggufAdvice(reason,id,generate,signal){
  const category=classify(reason)
  const fallback=options[category]
  if(signal.aborted||!/^gguf:[a-f0-9]{64}$/.test(id))return fallback
  const advice={
    wait:'Wait for the quota to reset.',
    offline:'Choose an installed model to work offline.',
    profile:'Open profile settings and check access.',
    review:'Check whether the request succeeded before trying again.'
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
    if(action.trim()==='wait'&&category==='quota')return 'Wait for the quota to reset. '+options[category]
  }catch{}finally{session?.destroy()}
  return options[category]
}
export function alertsPanel({box,button,field,report,finish}){
  const help=field('Local troubleshooting','checkbox')
  const chooser=field('Advice model · suggestions only','select')
  chooser.add(new Option('Browser model, if available',''))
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
        report('Model removed. Local troubleshooting is off.')
      }
      chooser.value=model
    }catch{report('Could not list local models.')}
  }
  help.onchange=()=>{
    helper=help.checked
    chooser.disabled=!helper
    if(helper)refresh()
    else{pending?.abort();model=chooser.value=''}
  }
  chooser.onchange=()=>{pending?.abort();model=chooser.value}
  window.addEventListener('mygent-models',refresh)
  button('System notifications',async()=>{
    if(!globalThis.Notification)throw Error('Web notifications are unavailable on this device')
    os=!os&&await Notification.requestPermission()==='granted'
    report(os?'System notifications enabled':'System notifications disabled')
  })
  const id=field('Telegram · numeric recipient ID')
  const secret=field('Your bot token','password')
  button('Enable Telegram for this session',()=>{
    const token=secret.value.trim(),recipient=id.value.trim()
    secret.value=''
    if(!/^\d+:[\w-]{24,128}$/.test(token)||! /^-?\d{1,20}$/.test(recipient))throw Error('Check the token and ID')
    if(!confirm('Send model failure alerts to Telegram chat '+recipient+'? Conversation text stays private.'))return
    telegram={token,recipient}
    report('Alerts for chat '+recipient+' enabled')
  })
  button('Disable Telegram',()=>{telegram=null;secret.value='';report('Telegram disabled')})
  box.parentElement.addEventListener('hide-hub',()=>{secret.value=''})
  finish()
}
