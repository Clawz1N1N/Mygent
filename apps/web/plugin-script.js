// One fresh interpreter inside the disposable plugin worker. No host eval, SDK,
// dynamic module loader, ambient file descriptors, browser objects or credentials.
const runtimes={
  py:['micropython','d5913c9327072e71d3e7a2e9384ea326f7d784bcc2f50a01b602c52bd2bdcafd'],
  js:['quickjs','5444a33a3abf9aadf00fe54ee345911aef39bce9fa2abf5b272ba4154eee17a4']
}
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true})
const limit=65536
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
const denied=()=>{throw Error('Unsupported plugin capability. Only isolated text tools are allowed.')}
const tooLarge=()=>{throw Error('Tool output exceeds 64 KiB.')}

async function interpreter(kind){
  const [name,pin]=runtimes[kind]
  const res=await fetch(new URL('./plugin-'+name+'.wasm',import.meta.url),{credentials:'omit',redirect:'error'})
  if(!res.ok)throw Error('Missing '+name+' runtime')
  const bytes=await res.arrayBuffer()
  if(hex(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)))!==pin)throw Error('Interpreter integrity check failed.')
  return WebAssembly.compile(bytes)
}

function put(exports,text,alloc){
  const bytes=encoder.encode(text),size=bytes.length,ptr=alloc(size+1)
  if(!ptr)throw Error('Out of plugin memory.')
  const data=new Uint8Array(exports.memory.buffer,ptr,size+1)
  data.set(bytes);data[size]=0
  return [ptr,size]
}

// This adapter is evaluated by QuickJS in the Wasm instance. Validate the
// supported argument forms inside the guest.
import {codeToolAdapter,vercelAdapter,langchainAdapter,pythonBindings,pythonModules,toolAdapter,piAdapter,smolClassAdapter,pythonAdapter,pythonAgentAdapter,pythonFunctionAdapter,haystackAdapter,hermesAdapter,openaiFunctionAdapter,schemaToolAdapter,sdkAdapter,adkAdapter,claudeAdapter,claudeJsAdapter,mcpAdapter,fastMcpAdapter} from './plugin-adapter.js'
async function javascript(module,source,input,validate){
  // Resolve common standalone exports, CommonJS functions and OpenCode's
  // object-style tool({execute}) interface. There is no dynamic import bridge.
  const pi=/\bpi\.registerTool\s*\(/.test(source)
  let adk=false,iface=false,typebox=false
  const names=[],factories=[]
  let opencode=false,langchain=false,vercel=false
  const lines=source.split('\n')
  // Kilo's SDK ships a source example with these two relative bindings.
  // They are static aliases only. No neighboring files are opened.
  const relative=lines[0]?.trim()==='import { Plugin } from "./index.js"'&&lines[1]?.trim()==='import { tool } from "./tool.js"'
  const body=lines.map((line,index)=>{
    const key=line.replace(/[\s;'"]/g,'')
    if(relative&&index<2||/^import(?:type\{Plugin\}|\{(?:type)?Plugin(?:,tool)?\}|\{tool,(?:type)?Plugin\}|\{tool\})from@(?:opencode-ai|kilocode)\/plugin$/.test(key)||
       /^import\{tool\}from@(?:opencode-ai|kilocode)\/plugin\/tool$/.test(key)){
      if(opencode)return ''
      opencode=true
      return codeToolAdapter
    }
    if(opencode){
      const plugin=line.match(/^\s*export const ([A-Za-z_$]\w*)\s*:\s*Plugin\s*=(.*)$/)
      if(plugin){
        factories.push(plugin[1])
        return 'const '+plugin[1]+' ='+plugin[2]
      }
      if(/^\s*export default async\b/.test(line))factories.push('module.exports')
    }
    if(/^import\{(?:DynamicTool(?:,DynamicStructuredTool)?|DynamicStructuredTool(?:,DynamicTool)?)\}from@langchain\/core\/tools$/.test(key)){
      if(langchain)return ''
      langchain=true
      return langchainAdapter
    }
    if(/^import\{(?:tool|jsonSchema|tool,jsonSchema|jsonSchema,tool)\}fromai$/.test(key)){
      if(vercel)return ''
      vercel=true
      return vercelAdapter
    }
    if(/^import\{tool\}from(?:@langchain\/core\/tools|langchain)$/.test(key))return ''
    if(/^import\{(?:tool|tool,createSdkMcpServer|createSdkMcpServer,tool)\}from@anthropic-ai\/claude-agent-sdk$/.test(key))
      return 'const __mgClaudeServerRequired='+key.includes('createSdkMcpServer')+';'+claudeJsAdapter
    if(/^import\{(?:Agent,tool|tool,Agent|tool)\}from@openai\/agents(?:-core)?$/.test(key))
      return sdkAdapter+'tool=__mgSdkTool;const Agent=__mgAgent;'
    if(/^import\{(?:FunctionTool(?:,(?:Llm)?Agent)?|(?:Llm)?Agent,FunctionTool)\}from@google\/adk$/.test(key)){
      adk=true
      return sdkAdapter+adkAdapter
    }
    if(adk){
      if(/^interface \w+ \{$/.test(line.trim())){iface=true;return ''}
      if(iface){
        if(line.trim()==='}'){iface=false;return ''}
        if(!/^\s*\w+\??:\s*[\w '|"_-]+;\s*$/.test(line))throw Error('Unsupported ADK interface')
        return ''
      }
      line=line.replace(/^(\s*async function \w+\(\{(\w+)\}): \{\2: (string|number|boolean)\}\): Promise<\w+> \{\s*$/,'$1) {')
    }
    if(key==='import{createTool}from@mastra/core/tools')return sdkAdapter+'const createTool=__mgSdkTool;'
    if(/^import(?:z|\{z\}|\*asz)fromzod(?:\/v[34])?$/.test(key))return 'const z=__mgTool.schema;'
    if(key==='import{McpServer}from@modelcontextprotocol/sdk/server/mcp.js')return mcpAdapter+'const McpServer=__mgMcpServer;'
    if(/^import\{Type\}from(?:@earendil-works\/pi-ai|@mariozechner\/pi-ai|@sinclair\/typebox|typebox)$/.test(key)){
      typebox=true
      return 'const Type=__mgType;'
    }
    if(pi&&/^import\{(?:StringEnum|StringEnum,Type|Type,StringEnum)\}from@(?:earendil-works|mariozechner)\/pi-ai$/.test(key))return key.includes('Type')?'const Type=__mgType;':''
    if(pi&&line.includes('StringEnum(['))line=line.replace('] as const)','])').replace('] as const,','],')
    if(/^import\{(?:defineTool(?:,typeExtensionAPI)?|typeExtensionAPI)\}from@(?:earendil-works|mariozechner)\/pi-coding-agent$/.test(key))return key.includes('defineTool')?'const defineTool=value=>value;':''
    if(/^importtype\{ExtensionAPI\}from@(?:earendil-works|mariozechner)\/pi-coding-agent$/.test(key))return ''
    const match=line.match(/^\s*export const ([A-Za-z_$]\w*)\s*=\s*tool\(/)
    if(match)names.push(match[1])
    if(pi&&line.trimStart().startsWith('export default '))line=line.replace(/pi:\s*ExtensionAPI\b/,'pi')
    return line.replace(/^\s*export default /,'module.exports = ').replace(/^\s*export /,'')
  }).join('\n')
  const script=toolAdapter+(pi||typebox?piAdapter:'')+body+'\n;'+names.map(n=>'module.exports.'+n+'='+n+';').join('')+
    '__mgInvoke('+JSON.stringify(input)+','+pi+',['+factories.join(',')+'])'
  let e
  const env={host_interrupt:()=>0,host_get_timezone_offset:()=>0,host_promise_rejection:denied,
    host_call:denied,host_module_load:denied,host_module_normalize:denied}
  const wasi={
    fd_close:denied,fd_fdstat_get:denied,fd_seek:denied,fd_write:denied,
    random_get(ptr,n){crypto.getRandomValues(new Uint8Array(e.memory.buffer,ptr,n));return 0},
    clock_time_get(id,t,ptr){new DataView(e.memory.buffer).setBigUint64(ptr,0n,true);return 0}
  }
  e=(await WebAssembly.instantiate(module,{env,wasi_snapshot_preview1:wasi})).exports
  e._initialize()
  if(e.qjs_init())throw Error('QuickJS initialization failed.')
  e.qjs_set_memory_limit(8*1024*1024)
  const [ptr,n]=put(e,script,e.wasm_malloc)
  const [file]=put(e,'plugin.js',e.wasm_malloc)
  let result=e.qjs_eval(ptr,n,file,validate?32:0) // JS_EVAL_FLAG_COMPILE_ONLY
  if(e.qjs_is_exception(result))throw Error(validate?'Invalid or unsupported JavaScript module.':'JavaScript tool failed. Check entry point and arguments.')
  if(validate)return 'QuickJS'
  if(e.qjs_is_promise(result)){
    // Drive the guest's own job queue only. No host promises, timers or I/O.
    for(let jobs=0;!e.qjs_promise_state(result)&&jobs<1024;jobs++){
      if(e.qjs_execute_pending_job()<=0)break
    }
    if(e.qjs_promise_state(result)!==1)throw Error('JavaScript promise failed or requires unsupported asynchronous I/O.')
    result=e.qjs_promise_result(result)
  }
  if(!e.qjs_is_string(result))throw Error('JavaScript tool must return a string.')
  const size=e.wasm_malloc(4),value=e.qjs_get_string_len(result,size)
  if(!value)throw Error('Invalid tool result.')
  const len=new DataView(e.memory.buffer).getUint32(size,true)
  if(len>limit)tooLarge()
  return decoder.decode(new Uint8Array(e.memory.buffer,value,len))
}

async function python(module,source,input,validate){
  // Call the port's C ABI directly. In particular, never load the Emscripten
  // bridge that would expose JS object handles and a virtual filesystem.
  let e,written=0
  const output=new Uint8Array(limit),env=Object.create(null),wasi=Object.create(null)
  const jump=Symbol()
  for(const {name,module:ns} of WebAssembly.Module.imports(module)){
    const imports=ns==='env'?env:wasi
    imports[name]=denied
    if(name.startsWith('__syscall_'))imports[name]=()=>-2
    if(name.startsWith('invoke_'))imports[name]=(index,...args)=>{
      const sp=e.emscripten_stack_get_current()
      try{return e.__indirect_function_table.get(index)(...args)}
      catch(error){
        if(error!==jump)throw error
        e._emscripten_stack_restore(sp)
        e.setThrew(1,0)
      }
    }
  }
  env._emscripten_throw_longjmp=()=>{throw jump}
  env.mp_js_random_u32=()=>crypto.getRandomValues(new Uint32Array(1))[0]
  env.mp_js_time_ms=env.mp_js_ticks_ms=()=>0
  wasi.fd_write=(fd,vec,n,out)=>{
    if(fd!==1||n<0||n>1024)return 8
    const view=new DataView(e.memory.buffer)
    let size=0
    for(let i=0;i<n;i++){
      const p=view.getUint32(vec+i*8,true),len=view.getUint32(vec+i*8+4,true)
      if(written+len>limit)tooLarge()
      output.set(new Uint8Array(e.memory.buffer,p,len),written)
      written+=len
      size+=len
    }
    view.setUint32(out,size,true)
    return 0
  }
  e=(await WebAssembly.instantiate(module,{env,wasi_snapshot_preview1:wasi})).exports
  e.__wasm_call_ctors()
  e.mp_js_init(2048,2*1024*1024)
  e.proxy_c_init()
  function exec(code){
    const [ptr,len]=put(e,code,e.malloc),out=e.malloc(12)
    e.mp_js_do_exec(ptr,len,out)
    if(new DataView(e.memory.buffer).getInt32(out,true)!==1)
      throw Error(validate?'Invalid or unsupported MicroPython syntax.':'Python tool failed. Check entry point, arguments and supported imports.')
  }
  // Decorators collect callable functions. No MCP listener, resources or host tools.
  const imports=new Set(Array.from(source.matchAll(/^(?:from|import)[ \t]+([\w.]+)/gm),m=>m[1]))
  const claude=imports.has('claude_agent_sdk')
  let setup='',agent=false,smol=false,functions=false
  for(const line of pythonBindings.trim().split('\n')){
    const [path,name,fn]=line.trim().split(' ')
    if(!imports.has(path))continue
    if((fn==='_mg_openai'||fn==='_MgToolContext')&&!source.includes('FunctionTool'))continue
    agent||=fn==='_mg_adk_agent'||fn==='_MgPydantic'
    functions||=fn==='_MgStructured'||fn==='_mg_autogen'
    smol||=fn==='_MgTool'
    setup+='_mg_install("'+path+'","'+name+'",'+fn+')\n'
  }
  const hermes=source.includes('.register_tool(')&&/^def register\(/m.test(source)
  const haystack=setup.includes('_mg_hay_')
  const openai=setup.includes('_mg_openai')
  const fast=setup.includes('("fastmcp')
  const decorated=claude||!!setup||hermes
  if(fast)source+='\n_mg_discover()\n'
  if(hermes)source+='\nregister(_MgHermes())\n'
  if(smol)source+="\n"+smolClassAdapter
  if(decorated)source=pythonAdapter+(agent?pythonAgentAdapter:'')+(claude?claudeAdapter:'')+
    (functions?pythonFunctionAdapter:'')+(hermes||haystack||openai?schemaToolAdapter:'')+
    (openai?openaiFunctionAdapter:'')+
    (fast?fastMcpAdapter:'')+
    (haystack?haystackAdapter:'')+(hermes?hermesAdapter:'')+
    (setup?pythonModules+setup:'')+'\n__name__="mygent_tool"\n'+source
  if(validate){
    exec('compile('+JSON.stringify(source)+',"plugin.py","exec")')
    return 'MicroPython'
  }
  exec(source)
  e.fflush(0)
  written=0
  exec((decorated?'fn=_mg_invoke\n':'fn=globals().get("transform") or globals().get("run") or globals().get("main")\n')+
    'result=fn('+JSON.stringify(input)+')\nif not isinstance(result,str): raise TypeError()')
  e.fflush(0)
  written=0
  exec('print(result,end="")')
  e.fflush(0)
  return decoder.decode(output.subarray(0,written))
}

export async function runScript(kind,bytes,input,validate,ready){
  if(!Object.hasOwn(runtimes,kind)||!bytes.length||bytes.length>131072)throw Error('Invalid script or over 128 KiB.')
  const source=decoder.decode(bytes)
  if(!source.trim()||source.includes('\0'))throw Error('Expected UTF-8 source.')
  const module=await interpreter(kind)
  ready?.()
  return (kind==='js'?javascript:python)(module,source,input,validate)
}
