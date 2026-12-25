// Google's unmodified CLI owns authentication, quota reads and the entire turn.
import {execFile} from 'node:child_process'
import {rmdir} from 'node:fs/promises'

function run(args,input,cwd,signal,env) {
  const binary=process.env.MYGENT_AGY_BIN || (process.platform==='win32'?'agy.exe':'agy')
  return new Promise((resolve,reject)=>{
    const child=execFile(binary,args,{cwd,signal,env,shell:false,windowsHide:true,encoding:'utf8',
      timeout:['usage','models'].includes(args[0])||args.includes('--status')?28000:180000,maxBuffer:4*1024*1024},
      (error,stdout)=>error?reject(error):resolve(stdout))
    child.stdin.on('error',()=>{}).end(input)
  })
}

// agy models prints one stable ID and a friendly name separated by a tab.
// Use the provider's canonical token for --model, never a display string.
function catalog(stdout){
  const ids=new Set()
  for(const line of stdout.split(/\r?\n/)){
    const [id,label]=line.split('\t')
    if(!label?.trim()||!/^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,119}$/.test(id))continue
    ids.add(id)
  }
  if(!ids.size)throw Error()
  return {models:[...ids]}
}

function accountLabel(stdout){
  const value=stdout?.trim().match(/^Signed in as ([a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,})(?: \([^\r\n]*\))?\.?$/i)?.[1]
  return value?.length<=254?value:undefined
}

function quota(stdout) {
  const {command,status}=JSON.parse(stdout)
  if(status!=='SUCCESS'||command?.name!=='usage'||!Array.isArray(command.data?.groups))throw Error()
  const additional=[]
  for(const group of command.data.groups) {
    const name=typeof group.name==='string'?group.name.slice(0,80):'Antigravity'
    for(const bucket of group.buckets??[]) {
      const fraction=bucket.remaining_fraction
      if(!Number.isFinite(fraction)||fraction<0||fraction>1)continue
      const window={usedPercent:Math.round((1-fraction)*10000)/100}
      const reset=Date.parse(bucket.reset_time)
      if(Number.isFinite(reset))window.resetsAt=Math.floor(reset/1000)
      if(bucket.window==='weekly')window.windowDurationMins=10080
      else if(/^(five_hour|five_hourly|5h|5_hour)$/.test(bucket.window))window.windowDurationMins=300
      else window.description=String(bucket.name||bucket.window||'Quota').slice(0,80)
      additional.push({name,primary:window})
    }
  }
  return {login:'antigravity',additional}
}

export async function antigravity({action,prompt,model,signal,home,execute=run}) {
  // Keep the official CLI's config, login and cache under the same private
  // profile for every operation. Never import the system profile's files.
  const env=home?{...process.env,HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,
    XDG_CONFIG_HOME:home,XDG_DATA_HOME:home,XDG_CACHE_HOME:home,XDG_STATE_HOME:home}:process.env
  // The standalone file imports the helper. The legacy desktop bridge embeds
  // both modules in a single program without a filesystem import location.
  const allocate=typeof providerWorkspace==='function'?providerWorkspace:(await import('./codex.mjs')).providerWorkspace
  const cwd=await allocate('agy')
  try {
    if(action==='login') {
      await execute(['login'],undefined,cwd,signal,env)
      const displayName=accountLabel(await execute(['login','--status'],undefined,cwd,signal,env))
      return {result:{login:'antigravity',...(displayName?{displayName}:{})}}
    }
    if(action==='models')return {result:catalog(await execute(['models'],undefined,cwd,signal,env))}
    if(action==='status'){
      const [usage,login]=await Promise.all([
        execute(['usage','--json'],undefined,cwd,signal,env).then(quota).catch(()=>null),
        execute(['login','--status'],undefined,cwd,signal,env).catch(()=>'')
      ])
      const displayName=accountLabel(login)
      // An unavailable quota endpoint must not hide a verified CLI identity.
      if(!usage&&!displayName)throw Error()
      const result=usage??{login:'antigravity',quotaUnavailable:true}
      if(displayName)result.displayName=displayName
      return {result}
    }
    if(action!=='chat'||!prompt)throw Error()
    // Strict asks on every tool, including reads. There is no interactive
    // approver. Do not enable credits, approve tools, or interpolate argv.
    const settings={toolPermission:'strict',agentMode:'',useG1Credits:false,allowNonWorkspaceAccess:false}
    const input=JSON.stringify({event:'user',message:{content:prompt}})+'\n'
    const stdout=await execute(['--no-server',...(model?['--model',model]:[]),'--input-format','stream-json','--output-format','stream-json',
      '--disable-slash-commands','--settings',JSON.stringify(settings)],input,cwd,signal,env)
    const event=JSON.parse(stdout.trim().split('\n').at(-1))
    const result=event.result
    if(event.event!=='result'||result?.status!=='SUCCESS'||typeof result.response!=='string')throw Error()
    const u=result.usage||{}
    const usage={}
    for(const [field,value] of Object.entries({input_tokens:u.input_tokens,output_tokens:u.output_tokens,
      total_tokens:u.total_tokens,cache_read_input_tokens:u.cache_read_tokens,thoughtsTokenCount:u.thinking_tokens})) {
      if(Number.isSafeInteger(value)&&value>=0)usage[field]=value
    }
    return {result:result.response,usage}
  } catch {
    return {error:'Antigravity CLI failed. Check agy login --status, agy usage and the installed CLI version.'}
  } finally {
    await rmdir(cwd).catch(()=>{})
  }
}
