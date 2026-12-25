// Optional SDK adapter. The GitHub runtime owns OAuth, token storage and refresh.
import {homedir,tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdir,mkdtemp,rmdir} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {spawn} from 'node:child_process'

// Only the SDK-supplied, verified sign-in URL reaches a native browser.
// Pass it as one argument. No shell, process output or login ticket is shared.
function openBrowser(url){
  const windows=process.platform==='win32'
  const launcher=windows?join(process.env.SystemRoot,'System32','rundll32.exe'):
    process.platform==='darwin'?'/usr/bin/open':'/usr/bin/xdg-open'
  const args=windows?[join(process.env.SystemRoot,'System32','url.dll')+',FileProtocolHandler',url]:[url]
  return new Promise((resolve,reject)=>{
    const child=spawn(launcher,args,{shell:false,windowsHide:true,stdio:'ignore'})
    child.once('error',reject)
    child.once('spawn',()=>{child.unref();resolve()})
  })
}

async function runtime(cwd){
  const {createRequire}=await import('node:module')
  const {pathToFileURL}=await import('node:url')
  const sdk=process.env.MYGENT_COPILOT_DIR
  const {CopilotClient}=await import(sdk?pathToFileURL(createRequire(join(sdk,'main.cjs')).resolve('@github/copilot-sdk')).href:'@github/copilot-sdk')
  const baseDirectory=join(homedir(),'.mygent','copilot')
  await mkdir(baseDirectory,{recursive:true,mode:0o700})
  const env={...process.env}
  for(const key of Object.keys(env))if(/^(?:GH_TOKEN|GITHUB_TOKEN|COPILOT_GITHUB_TOKEN|GH_ENTERPRISE_TOKEN|GITHUB_ENTERPRISE_TOKEN|COPILOT_HOME)$/i.test(key))delete env[key]
  return new CopilotClient({mode:'empty',baseDirectory,useLoggedInUser:true,workingDirectory:cwd,env})
}

export function summarizeQuota(auth,raw){
  if(!auth.isAuthenticated||auth.authType!=='user')return {login:'signed-out'}
  const status={login:'copilot',additional:[]}
  if(typeof auth.login==='string'&&/^[a-z\d-]{1,40}$/i.test(auth.login))status.username=auth.login
  for(const [name,value] of Object.entries(raw?.quotaSnapshots||{})){
    if(!value||value.isUnlimitedEntitlement||!Number.isFinite(value.remainingPercentage)||
      value.remainingPercentage<0||value.remainingPercentage>100)continue
    const primary={usedPercent:Math.round((100-value.remainingPercentage)*100)/100,description:name.replaceAll('_',' ').slice(0,60)}
    const reset=Date.parse(value.resetDate)
    if(Number.isFinite(reset))primary.resetsAt=Math.floor(reset/1000)
    status.additional.push({name:'GitHub',primary})
  }
  return status
}

function bounded(promise,ms,signal){
  let timeout,abort
  return Promise.race([promise,new Promise((_,reject)=>{
    timeout=setTimeout(()=>reject(Error('Deadline')),ms)
    if(signal){
      abort=()=>reject(Error('Cancelled'))
      if(signal.aborted)abort()
      else signal.addEventListener('abort',abort,{once:true})
    }
  })]).finally(()=>{clearTimeout(timeout);if(abort)signal.removeEventListener('abort',abort)})
}

export function createCopilot(factory=runtime){
  let pending
  async function close(state){
    if(!state)return
    clearTimeout(state.timer)
    if(pending===state)pending=null
    if(state.flowId)await bounded(state.client.rpc.accounts.login.cancel({flowId:state.flowId}),2000).catch(()=>{})
    if(state.client)await bounded(state.client.stop(),5000).catch(()=>{})
    await rmdir(state.cwd).catch(()=>{})
  }
  return async({action,prompt,system,ticket,model,signal,openGithub=openBrowser})=>{
    let state,retain=false
    try{
      if(action==='finish'){
        if(!pending||pending.ticket!==ticket)return {error:'Login expired'}
        state=pending;pending=null;clearTimeout(state.timer)
      }else{
        if(pending)return {error:'Complete the pending GitHub login first.'}
        state={cwd:await mkdtemp(join(tmpdir(),'mygent-copilot-'))}
        state.client=await factory(state.cwd)
        await bounded(state.client.start(),10000)
      }
      const client=state.client
      if(action==='login'||action==='connect'){
        signal?.throwIfAborted()
        const {flowId,step}=await bounded(client.rpc.accounts.login.begin({kind:'githubDotCom',method:'web',mode:'selectAccount'}),15000)
        state.flowId=flowId
        signal?.throwIfAborted()
        if(step.kind!=='open-url'||typeof step.url!=='string')throw Error()
        const url=new URL(step.url)
        if(url.protocol!=='https:'||url.origin!=='https://github.com'||url.username||url.password)throw Error()
        if(action==='login'){
          state.ticket=randomUUID()
          pending=state
          state.timer=setTimeout(()=>close(state).catch(()=>{}),180000)
          state.timer.unref?.()
          retain=true
          return {authorize:url.href,ticket:state.ticket}
        }
        await bounded(openGithub(url.href),10000,signal)
      }
      if(action==='finish'||action==='connect'){
        signal?.throwIfAborted()
        const step=await bounded(client.rpc.accounts.login.advance({flowId:state.flowId}),160000,signal)
        if(step.kind!=='completed'||step.result?.status!=='completed')throw Error()
        state.flowId=null
      }
      const auth=await bounded(client.getAuthStatus(),5000)
      if(auth.authType!=='user'||!auth.isAuthenticated)return {result:{login:'signed-out'},error:'Sign in with GitHub first.'}
      if(action==='models'){
        const available=await bounded(client.listModels(),10000)
        return {result:{models:available.filter(m=>m?.policy?.state!=='disabled'&&typeof m?.id==='string'&&
          /^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,119}$/.test(m.id)).map(m=>m.id)}}
      }
      if(action==='status'||action==='finish'||action==='connect'){
        const raw=await bounded(client.rpc.account.getQuota({}),6500).catch(()=>null)
        return {result:summarizeQuota(auth,raw)}
      }
      if(action!=='chat'||!prompt)throw Error()
      signal?.throwIfAborted()
      const session=await bounded(client.createSession({
        systemMessage:{mode:'replace',content:(system?.trim()||'You provide text inference for Mygent.')+
          '\nMygent alone handles permissions and execution. Reply in text. Never run tools or simulate observations.'},
        availableTools:[],excludedTools:['builtin:*','mcp:*','custom:*'],enableConfigDiscovery:false,
        onPermissionRequest:()=>({kind:'reject'}),workingDirectory:state.cwd,
        infiniteSessions:{enabled:false},...(model?{model}:{})
      }),15000)
      const usage={}
      let actual=model
      session.on('assistant.usage',({data})=>{
        if(typeof data.model==='string')actual=data.model
        for(const [key,n] of Object.entries({input_tokens:data.inputTokens,output_tokens:data.outputTokens,
          cache_read_input_tokens:data.cacheReadTokens})){
          if(Number.isSafeInteger(n)&&n>=0)usage[key]=(usage[key]||0)+n
        }
      })
      signal?.throwIfAborted()
      const stop=()=>session.abort().catch(()=>{})
      signal?.addEventListener('abort',stop,{once:true})
      let answer
      try{answer=await session.sendAndWait({prompt},155000)}
      finally{signal?.removeEventListener('abort',stop)}
      if(!answer?.data?.content?.trim())throw Error()
      return {result:answer.data.content,model:actual,usage}
    }catch{
      return {error:'GitHub Copilot unavailable. Install the optional SDK, check sign-in and your plan. No automatic resubmission.'}
    }finally{if(!retain)await close(state)}
  }
}
