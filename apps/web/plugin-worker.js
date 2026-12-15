// ABI v1: no host imports except a capped memory. Input/output UTF-8 on page 31.
self.onmessage=async({data:{binary,text,validate}})=>{
  try{
    const bytesIn=Uint8Array.from(atob(binary),c=>c.charCodeAt(0))
    const module=await WebAssembly.compile(bytesIn)
    // After engine validation, inspect only section boundaries. Forbid any
    // module-defined memory in addition to the capped imported one.
    for(let i=8;i<bytesIn.length;){
      const type=bytesIn[i++]
      if(type===5)throw Error('Власна пам’ять Wasm заборонена')
      let size=0,shift=0,b
      do{b=bytesIn[i++]; size+=(b&127)*2**shift; shift+=7}while(b&128)
      i+=size
    }
    const imports=WebAssembly.Module.imports(module)
    if(imports.length!==1||imports[0].module!=='env'||imports[0].kind!=='memory'||imports[0].name!=='memory')
      throw Error('Очікується лише обмежена пам’ять env.memory')
    if(!WebAssembly.Module.exports(module).some(e=>e.name==='transform'&&e.kind==='function'))
      throw Error('Потрібна функція transform')
    // Instantiation runs the module start section. Inspection must stop here.
    if(validate){self.postMessage({value:true});return}
    const memory=new WebAssembly.Memory({initial:32,maximum:32})
    const {exports}=await WebAssembly.instantiate(module,{env:{memory}})
    if(typeof exports.transform!=='function') throw Error('Потрібна функція transform')
    const bytes=new TextEncoder().encode(text)
    if(bytes.length>65536)throw Error('Ліміт входу 64 KiB')
    new Uint8Array(memory.buffer,31*65536).set(bytes)
    const length=exports.transform(bytes.length)
    if(!Number.isInteger(length)||length<0||length>65536)throw Error('Некоректний розмір результату')
    self.postMessage({value:new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(memory.buffer,31*65536,length))})
  }catch(e){self.postMessage({error:String(e.message).slice(0,180)})}
}
