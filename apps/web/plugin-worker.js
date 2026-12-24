// WASI Preview 1 command filter. No filesystem, environment, sockets, clock
// or ambient descriptors. All handles represent this one invocation only.
const wasiNames=new Set(['fd_read','fd_write','fd_fdstat_get','fd_seek','fd_close','proc_exit'])
async function wasiModule(bytes,module,imports){
  if(!imports.every(i=>i.module==='wasi_snapshot_preview1'&&i.kind==='function'&&wasiNames.has(i.name)))
    throw Error('Unsupported WASI capability. Only text input and output are available.')
  const exports=WebAssembly.Module.exports(module)
  if(!exports.some(e=>e.kind==='memory'&&e.name==='memory')||!exports.some(e=>e.kind==='function'&&e.name==='_start'))
    throw Error('WASI requires memory and _start exports')
  // Engine validation precedes this scan. Rewrite only an unbounded memory
  // declaration, adding a hard 2 MiB ceiling, then validate the result again.
  let i=8,capped
  function number(){
    let value=0,shift=0,b
    do{b=bytes[i++];value+=(b&127)*2**shift;shift+=7}while(b&128)
    return value
  }
  while(i<bytes.length){
    const start=i,type=bytes[i++],length=number(),end=i+length
    if(type===8)throw Error('WASI startup must be explicit')
    if(type===4&&(number()!==1||bytes[i++]!==112||number()!==1||number()>4096||number()>4096||i!==end))
      throw Error('WASI requires a bounded function table')
    if(type===5){
      if(number()!==1)throw Error('WASI requires one memory')
      const flags=number(),min=number()
      if(flags>1||min>32||flags===1&&number()>32||i!==end)throw Error('WASI memory exceeds the 2 MiB sandbox')
      if(!flags){
        capped=new Uint8Array(start+6+bytes.length-end)
        capped.set(bytes.subarray(0,start))
        capped.set([5,4,1,1,min,32],start)
        capped.set(bytes.subarray(end),start+6)
      }
    }
    i=end
  }
  return capped?WebAssembly.compile(capped):module
}

async function runWasi(module,input){
  const output=new Uint8Array(65536),closed=new Set(),exit=Symbol()
  let memory,read=0,written=0,errBytes=0
  function transfer(fd,ptr,count,result,reading){
    if(closed.has(fd)||(reading?fd!==0:fd!==1&&fd!==2))return 8 // EBADF
    if(!Number.isInteger(count)||count<0||count>1024)throw Error('Invalid WASI vector count')
    const view=new DataView(memory.buffer)
    let total=0
    for(let i=0;i<count;i++){
      const addr=view.getUint32(ptr+i*8,true),length=view.getUint32(ptr+i*8+4,true)
      const bytes=new Uint8Array(memory.buffer,addr,length)
      if(reading){
        const n=Math.min(length,input.length-read)
        bytes.set(input.subarray(read,read+n))
        read+=n
        total+=n
        if(n<length)break
      }else{
        if(written+errBytes+length>output.length)throw Error('WASI output exceeds 64 KiB')
        if(fd===1){output.set(bytes,written);written+=length}
        else errBytes+=length
        total+=length
      }
    }
    view.setUint32(result,total,true)
    return 0
  }
  const wasi={
    fd_read:(fd,p,n,r)=>transfer(fd,p,n,r,true),
    fd_write:(fd,p,n,r)=>transfer(fd,p,n,r,false),
    fd_seek:()=>70, // ESPIPE
    fd_close(fd){
      if(![0,1,2].includes(fd)||closed.has(fd))return 8
      closed.add(fd)
      return 0
    },
    fd_fdstat_get(fd,ptr){
      if(![0,1,2].includes(fd)||closed.has(fd))return 8
      const stat=new Uint8Array(memory.buffer,ptr,24)
      stat.fill(0)
      stat[0]=2 // character device
      stat[8]=fd===0?2:64 // FD_READ or FD_WRITE
      return 0
    },
    proc_exit(code){
      if(code!==0)throw Error('WASI command failed')
      throw exit
    }
  }
  const instance=await WebAssembly.instantiate(module,{wasi_snapshot_preview1:wasi})
  memory=instance.exports.memory
  try{instance.exports._start()}catch(e){if(e!==exit)throw e}
  return new TextDecoder('utf-8',{fatal:true}).decode(output.subarray(0,written))
}

self.onmessage=async({data:{binary,text,validate,phases}})=>{
  // Guest code cannot post messages or reset its own deadline.
  const ready=()=>{if(phases)self.postMessage({phase:'execute'})}
  try{
    const bytesIn=Uint8Array.from(atob(binary),c=>c.charCodeAt(0))
    const bytes=new TextEncoder().encode(text)
    if(bytes.length>65536)throw Error('Ліміт входу 64 KiB')
    const header=String.fromCharCode(...bytesIn.subarray(0,19))
    const script=/^Mygent\.Script\.1\n(js|py)\n$/.exec(header)
    if(script){
      const {runScript}=await import('./plugin-script.js')
      self.postMessage({value:await runScript(script[1],bytesIn.subarray(header.length),text,validate,ready)})
      return
    }
    ready()
    const module=await WebAssembly.compile(bytesIn)
    const imports=WebAssembly.Module.imports(module)
    if(imports.some(i=>i.module==='wasi_snapshot_preview1')){
      const command=await wasiModule(bytesIn,module,imports)
      self.postMessage({value:validate?'WASI Preview 1':await runWasi(command,bytes)})
      return
    }
    // ABI v1: no host imports except a capped memory. UTF-8 on page 31.
    // After engine validation, inspect only section boundaries. Forbid any
    // module-defined memory in addition to the capped imported one.
    for(let i=8;i<bytesIn.length;){
      const type=bytesIn[i++]
      if(type===5)throw Error('Власна пам’ять Wasm заборонена')
      let size=0,shift=0,b
      do{b=bytesIn[i++]; size+=(b&127)*2**shift; shift+=7}while(b&128)
      i+=size
    }
    if(imports.length!==1||imports[0].module!=='env'||imports[0].kind!=='memory'||imports[0].name!=='memory')
      throw Error('Очікується лише обмежена пам’ять env.memory')
    if(!WebAssembly.Module.exports(module).some(e=>e.name==='transform'&&e.kind==='function'))
      throw Error('Потрібна функція transform')
    // Instantiation runs the module start section. Inspection must stop here.
    if(validate){self.postMessage({value:true});return}
    const memory=new WebAssembly.Memory({initial:32,maximum:32})
    const {exports}=await WebAssembly.instantiate(module,{env:{memory}})
    if(typeof exports.transform!=='function') throw Error('Потрібна функція transform')
    new Uint8Array(memory.buffer,31*65536).set(bytes)
    const length=exports.transform(bytes.length)
    if(!Number.isInteger(length)||length<0||length>65536)throw Error('Некоректний розмір результату')
    self.postMessage({value:new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(memory.buffer,31*65536,length))})
  }catch(e){self.postMessage({error:String(e.message).slice(0,180)})}
}
