// Explicit manual test only. No credentials or real chat data are passed to
// either provider. A generation consumes a small amount of subscription quota.
import {serve} from './subscriptions.mjs'
import {existingCodex,existingAntigravity} from '../apps/desktop/shell/packages.mjs'

const providers={
  codex:{status:'status',models:'codex-models',chat:'codex',login:'chatgpt'},
  antigravity:{status:'agy-status',models:'agy-models',chat:'agy-chat',login:'antigravity'}
}
const [provider,option,...extra]=process.argv.slice(2)
if(!Object.hasOwn(providers,provider)||extra.length||(option&&option!=='--send-one')){
  console.error('Usage: node tools/check-live-subscriptions.mjs codex|antigravity [--send-one]')
  process.exit(2)
}
const config=providers[provider]
if(provider==='antigravity'&&!process.env.MYGENT_AGY_BIN){
  const binary=await existingAntigravity()
  if(binary)process.env.MYGENT_AGY_BIN=binary
}
const server=await serve({port:0,systemCodex:provider==='codex'?await existingCodex():undefined})
const origin='http://127.0.0.1:'+server.address().port
async function post(path,body={},model){
  const headers={Origin:origin,'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'}
  if(model)headers['X-Mygent-Model']=model
  const response=await fetch(origin+'/bridge/'+path,{method:'POST',headers,body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(190000)})
  if(!response.ok)throw Error()
  const data=await response.json()
  if(data.error)throw Error()
  return data
}
let stage='account status'
try{
  const {result:status}=await post(config.status)
  if(status.login!==config.login)throw Error()
  const windows=[status,...(status.additional||[])].flatMap(group=>[group.primary,group.secondary]).filter(Boolean)
  const eligible=windows.length>0&&windows.every(w=>Number.isFinite(w.usedPercent)&&w.usedPercent<100)&&
    (provider!=='codex'||status.ordinaryUsageAllowed===true)
  console.log(provider,{authenticated:true,labelPresent:!!status.displayName,quotaWindows:windows.length,eligible})
  stage='model discovery'
  const {result:{models}}=await post(config.models)
  if(!Array.isArray(models)||!models.length||!models.every(m=>typeof m==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,119}$/.test(m)))throw Error()
  console.log(provider,'models',models.length)
  if(option==='--send-one'){
    stage='included quota check'
    if(!eligible)throw Error()
    const model=models.find(m=>provider==='codex'?m.endsWith('-luna'):m.endsWith('-low'))??models[0]
    stage='single request (do not retry automatically)'
    const reply=await post(config.chat,[{role:'system',content:'You are Mygent. Respond to the test request with exactly MYGENT_OK. Do not use tools.'},{role:'user',content:'Run the text-only test. Return the required marker.'}],model)
    stage='reply and privacy checks'
    if(reply.result?.trim()!=='MYGENT_OK'||(status.displayName&&JSON.stringify(reply).includes(status.displayName)))throw Error()
    console.log(provider,'MYGENT_OK',{usageReported:!!reply.usage})
  }
}catch{
  console.error(provider,'failed at',stage)
  process.exitCode=1
}finally{
  server.close()
}
