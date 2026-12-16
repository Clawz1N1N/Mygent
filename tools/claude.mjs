// The interactive CLI owns authentication and inference. Only a reduced
// status crosses the bridge. No auth files, transcripts or tokens are read.
import {execFile as claudeExec,spawn as claudeSpawn} from 'node:child_process'
import {mkdir as claudeMkdir,realpath as claudeRealpath} from 'node:fs/promises'
import {homedir as claudeHome} from 'node:os'
import {join as claudeJoin,isAbsolute as claudeAbsolute,delimiter as claudeDelimiter} from 'node:path'

async function findClaude(){
  const name=process.platform==='win32'?'claude.exe':'claude'
  const custom=process.env.MYGENT_CLAUDE_BIN
  const candidates=custom?[custom]:[claudeJoin(claudeHome(),'.local','bin',name),
    ...(process.env.PATH||'').split(claudeDelimiter).filter(claudeAbsolute).map(d=>claudeJoin(d,name))]
  for(const item of candidates)if(claudeAbsolute(item)){
    const full=await claudeRealpath(item).catch(()=>null)
    if(full&&(process.platform!=='win32'||/\.exe$/i.test(full)))return full
  }
  throw Error()
}

async function launchClaude(action){
  const bin=await findClaude()
  const cwd=claudeJoin(claudeHome(),'.mygent','claude-workspace')
  await claudeMkdir(cwd,{recursive:true,mode:0o700})
  if(action==='status')return new Promise((resolve,reject)=>{
    claudeExec(bin,['auth','status','--json'],{shell:false,windowsHide:true,timeout:12000,maxBuffer:32768,cwd},
      (error,stdout)=>error&&!stdout?reject(error):resolve(stdout))
  })
  // No user-controlled arguments. Show a real interactive terminal on explicit request.
  const [program,args]=process.platform==='win32'?[bin,[]]:
    process.platform==='darwin'?['/usr/bin/open',['-a','Terminal',bin]]:['/usr/bin/x-terminal-emulator',['-e',bin]]
  await new Promise((resolve,reject)=>{
    const child=claudeSpawn(program,args,{cwd,stdio:'ignore',detached:true,shell:false,windowsHide:false})
    child.once('error',reject)
    child.once('spawn',()=>{child.unref();resolve()})
  })
}
export async function claudePlugin({action,execute=launchClaude}){
  try{
    if(!['status','open'].includes(action))throw Error()
    const output=await execute(action)
    if(action==='open')return {result:{opened:true}}
    const value=JSON.parse(output)
    if(typeof value.loggedIn!=='boolean')throw Error()
    const status={loggedIn:value.loggedIn}
    if(value.loggedIn&&['free','pro','max','team','enterprise'].includes(value.subscriptionType))status.plan=value.subscriptionType
    return {result:status}
  }catch{return {error:'Install the official Claude Code CLI or configure MYGENT_CLAUDE_BIN and a terminal.'}}
}
