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
// common scalar argument forms instead of silently ignoring a tool schema.
const toolAdapter = `
const module={exports:{}},exports=module.exports
function tool(spec){
  return {execute(args){
    if(!args||typeof args!=="object"||Array.isArray(args)) throw Error("Object expected")
    if(!spec.args)return spec.execute(args)
    const values=Object.create(null)
    for(const [key,field] of Object.entries(spec.args)){
      const value=Object.hasOwn(args,key)?args[key]:undefined
      if(!field.accept(value))throw Error("Invalid argument")
      if(value!==undefined)values[key]=value
    }
    return spec.execute(values)
  }}
}
function scalar(accept){
  return {accept,describe(){return this},optional(){return scalar(v=>v===undefined||accept(v))}}
}
tool.schema={
  string:()=>scalar(v=>typeof v==="string"),
  number:()=>scalar(Number.isFinite),
  boolean:()=>scalar(v=>typeof v==="boolean"),
  enum:items=>scalar(v=>items.includes(v))
}
`
async function javascript(module,source,input,validate){
  // Resolve common standalone exports, CommonJS functions and OpenCode's
  // object-style tool({execute}) interface. There is no dynamic import bridge.
  source=source.replace(/^\s*import\s*\{\s*tool\s*\}\s*from\s*['"]@opencode-ai\/plugin['"];?\s*$/gm,'')
    .replace(/^\s*export\s+default\s+/m,'module.exports = ')
    .replace(/^\s*export\s+(?=(?:async\s+)?(?:function|const|let|var)\b)/gm,'')
  const script=toolAdapter+source+
    '\n;(()=>{const p=module.exports, fn=typeof transform==="function"?transform:typeof run==="function"?run:typeof p==="function"?p:p.transform||p.run;'+
    'const arg='+JSON.stringify(input)+';if(typeof fn==="function")return fn(arg);'+
    'const t=typeof execute==="function"?{execute}:p;return t.execute(JSON.parse(arg))})()'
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
  // No source or input is ever interpolated as executable statements.
  if(validate){
    exec('compile('+JSON.stringify(source)+',"plugin.py","exec")')
    return 'MicroPython'
  }
  exec(source)
  e.fflush(0)
  written=0
  exec('fn=globals().get("transform") or globals().get("run") or globals().get("main")\n'+
    'result=fn('+JSON.stringify(input)+')\nif not isinstance(result,str): raise TypeError()\nprint(result,end="")')
  e.fflush(0)
  return decoder.decode(output.subarray(0,written))
}

export async function runScript(kind,bytes,input,validate){
  if(!Object.hasOwn(runtimes,kind)||!bytes.length||bytes.length>131072)throw Error('Invalid script or over 128 KiB.')
  const source=decoder.decode(bytes)
  if(!source.trim()||source.includes('\0'))throw Error('Expected UTF-8 source.')
  const module=await interpreter(kind)
  return (kind==='js'?javascript:python)(module,source,input,validate)
}
