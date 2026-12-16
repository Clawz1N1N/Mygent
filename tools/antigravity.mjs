// Google's unmodified CLI owns authentication, quota reads and the entire turn.
import {execFile} from 'node:child_process'
import {mkdtemp, rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

function run(args,input,cwd,signal) {
  const binary=process.env.MYGENT_AGY_BIN || (process.platform==='win32'?'agy.exe':'agy')
  return new Promise((resolve,reject)=>{
    const child=execFile(binary,args,{cwd,signal,shell:false,windowsHide:true,encoding:'utf8',
      timeout:args[0]==='usage'?14000:180000,maxBuffer:4*1024*1024},
      (error,stdout)=>error?reject(error):resolve(stdout))
    child.stdin.on('error',()=>{}).end(input)
  })
}

function quota(stdout) {
  const {command,status}=JSON.parse(stdout)
  if(status!=='SUCCESS'||command?.name!=='usage'||!Array.isArray(command.data?.groups))throw Error()
  const additional=[]
  for(const group of command.data.groups.slice(0,16)) {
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

export async function antigravity({action,prompt,model,signal,execute=run}) {
  const cwd=await mkdtemp(join(tmpdir(),'mygent-agy-'))
  try {
    if(action==='login') {
      await execute(['login'],undefined,cwd)
      await execute(['login','--status'],undefined,cwd)
      return {result:{login:'antigravity'}}
    }
    if(action==='status')return {result:quota(await execute(['usage','--json'],undefined,cwd))}
    if(action!=='chat'||!prompt)throw Error()
    // Strict asks on every tool, including reads. There is no interactive
    // approver. Do not enable credits, approve tools, or interpolate argv.
    const settings={toolPermission:'strict',agentMode:'',useG1Credits:false,allowNonWorkspaceAccess:false}
    const input=JSON.stringify({event:'user',message:{content:prompt}})+'\n'
    const stdout=await execute([...(model?['--model',model]:[]),'--input-format','stream-json','--output-format','stream-json',
      '--disable-slash-commands','--settings',JSON.stringify(settings)],input,cwd,signal)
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
