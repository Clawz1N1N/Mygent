import {localGenerate} from './engine.js'

// ChatGPT means the subscription profile. Never silently substitute an API account.
const providers={
  deepseek:'deepseek', 'deep seek':'deepseek', 'діпсік':'deepseek',
  chatgpt:'codex', 'chat gpt':'codex', codex:'codex', 'чатгпт':'codex',
  openai:'openai', gemini:'google', claude:'anthropic', anthropic:'anthropic',
  grok:'xai', kimi:'kimi', mistral:'mistral', groq:'groq', openrouter:'openrouter', ollama:'ollama'
}
const delegation=/(?:^|[^\p{L}\p{N}])(?:нехай|хай|доручи|використай|залучи|передай|let|ask|use)(?![\p{L}\p{N}])/u
const files=/файл|вкладен|files?|attachments?/u
const analysis=/аналіз|розбир|розбер|дослід|analys|analyz|inspect|research/u
const improve=/доопрац|дороб|виправ|покращ|перероб|реаліз|напиш|implement|improve|fix|write|refin/u
const test=/тест|перевір|test|review|verify|check/u
const hasTask=s=>analysis.test(s)||improve.test(s)||test.test(s)

function mentions(text,profiles){
  const aliases=new Map(Object.entries(providers).map(([name,provider])=>[name,profiles.filter(p=>p.provider===provider)]))
  for(const p of profiles){
    const label=p.label?.trim().toLowerCase()
    if(!label||label.length<2||label.length>80||Object.hasOwn(providers,label))continue
    if(!aliases.has(label))aliases.set(label,[])
    aliases.get(label).push(p)
  }
  const names=[...aliases.keys()].sort((a,b)=>b.length-a.length).map(s=>s.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&'))
  const pattern=new RegExp('(?<![\\p{L}\\p{N}_])(?:'+names.join('|')+')(?![\\p{L}\\p{N}_])','gu')
  const found=[]
  for(const m of text.matchAll(pattern)){
    const name=m[0]
    if(found.length)found.at(-1).task=text.slice(found.at(-1).end,m.index)
    found.push({name,profiles:aliases.get(name),start:m.index,end:m.index+name.length})
  }
  if(found.length)found.at(-1).task=text.slice(found.at(-1).end)
  return found
}

export function explicitPlan(goal,profiles){
  const text=goal.trim().toLowerCase()
  const named=mentions(text,profiles)
  if(!named.length)return null
  // Don't treat a comparison or a mention in ordinary chat as a delegation.
  if(!delegation.test(text)&&!(named.length>=2&&named.every(m=>hasTask(m.task))))return null
  const negated=named.some(m=>/(?:^|\s)(?:не|без|except|without|not)\s+(?:\S+\s+){0,3}$/u.test(text.slice(0,m.start)))
  if(named.length>3||negated)
    throw Error('Уточніть послідовність до трьох етапів через /team. Номери профілів є в /models.')
  const accounts=[],roles=[]
  for(const [i,{name,profiles,task}] of named.entries()){
    const active=profiles.filter(a=>a.enabled)
    if(!active.length)throw Error('Увімкніть або додайте профіль «'+name+'» у моделях та акаунтах.')
    if(active.length>1)throw Error('Для «'+name+'» є кілька профілів. Вкажіть унікальну назву або номер у /team через /models.')
    const last=i===named.length-1
    const role=files.test(task)&&!improve.test(task)&&!test.test(task)?'Розбір файлів':
      improve.test(task)?'Аналіз і доопрацювання':test.test(task)?'Тестування':
      analysis.test(task)||i===0&&!last?'Дослідження':i===2?'Перевірка':'Рішення'
    accounts.push(active[0])
    roles.push(role)
    if(last&&improve.test(task)&&test.test(task)&&accounts.length<3){
      accounts.push(active[0])
      roles.push('Тестування')
    }
  }
  return {accounts,roles,goal,source:'За вашим запитом'}
}

// Only a digit can select a fixed proposal. No model output becomes a command,
// new account, role, URL, wait duration or user-visible chat message.
async function choose(model,question,options,signal,generate){
  signal?.throwIfAborted()
  if(!/^gguf:[a-f0-9]{64}$/.test(model))return
  const local=new AbortController()
  const abort=()=>local.abort()
  const timer=setTimeout(abort,20000)
  signal?.addEventListener('abort',abort,{once:true})
  const choices=options.map((_,i)=>String(i+1))
  const content=[question,...options.map(([,label],i)=>choices[i]+' = '+label),'Reply with one digit only.'].join('\n')
  try{
    const cancelled=new Promise(resolve=>local.signal.addEventListener('abort',()=>resolve(''),{once:true}))
    const result=await Promise.race([cancelled,generate({
      model,signal:local.signal,maxTokens:2,choices,messages:[{role:'user',content}]
    })])
    if(!local.signal.aborted)return options[choices.indexOf(result.trim())]?.[0]
  }catch{
    // Failed or unsupported local inference leaves the normal provider policy in charge.
  }finally{
    clearTimeout(timer)
    signal?.removeEventListener('abort',abort)
    signal?.throwIfAborted()
  }
}

export async function planRequest(goal,route,{model,planning},signal,generate=localGenerate){
  signal?.throwIfAborted()
  if(!goal.trim()||goal.trimStart().startsWith('/'))return null
  const disabled=route.accounts?.().filter(a=>!a.enabled)??[]
  const explicit=explicitPlan(goal,[...route.profiles(),...disabled])
  if(explicit)return explicit
  if(!planning||!model)return null
  const brief=goal.slice(0,512).toLowerCase()
  // Keep an explicit request for implementation AND tests in every candidate.
  const needsTests=improve.test(brief)&&test.test(brief)
  const options=[
    [['Рішення','Тестування'],'implement then test'],
    [['Дослідження','Рішення',needsTests?'Тестування':'Перевірка'],'research, implement, verify']
  ]
  if(!needsTests)options.unshift([null,'simple question, direct reply'],[['Дослідження','Рішення'],'research then solve'])
  const roles=await choose(model,'Choose a workflow for this request: '+JSON.stringify(brief),options,signal,generate)
  if(!roles)return null
  // Re-read the route after inference. Only the selected profile and its
  // explicitly enabled reserves can participate in an implicit proposal.
  const [primary,...others]=route()
  if(!primary?.enabled)return null
  const candidates=[primary,...others.filter(a=>a.enabled&&a.fallback)]
  const accounts=roles.map((_,i)=>candidates[i%candidates.length])
  return {accounts,roles,goal,source:'Локальна модель GGUF'}
}

export async function recoveryChoice({category,waitMs,canSwitch,canWait,signal},model,generate=localGenerate){
  signal?.throwIfAborted()
  if(!['budget','rate-limit','provider'].includes(category))return
  const options=[]
  if(canWait===true&&Number.isFinite(waitMs)&&waitMs>0)
    options.push(['wait','wait '+Math.ceil(waitMs/1000)+' seconds for reset'])
  if(canSwitch===true)options.push(['switch','switch to approved reserve now'])
  if(!options.length)return
  options.push(['stop','stop the task'])
  return choose(model,'Recover from '+category+'. Prefer continuing safely.',options,signal,generate)
}
