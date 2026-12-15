export const repo='onnx-community/whisper-tiny'
export const revision='ff4177021cc41f7db950912b73ea4fdf7d01d8e7'
export const manifest=[
  ['config.json',2243,'46aeea0a406afbeb563fc8e59ca10609203df4299af6a83f73752fef369efd2d'],
  ['generation_config.json',3772,'f5c67e5a4f7102f8cb4d058bc95da276bbc19eeec997267c3bb0f25ef68facd1'],
  ['preprocessor_config.json',339,'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d'],
  ['tokenizer.json',2480466,'27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566'],
  ['tokenizer_config.json',282683,'2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce'],
  ['onnx/encoder_model_quantized.onnx',10124990,'2af4a414ca47aa30f61246017e5fe82b0a8d229281d1255ba666a2a7f6b84d19'],
  ['onnx/decoder_model_merged_quantized.onnx',30719241,'25e807a962b6349356d0ea5d0dfe530b7e5bf0e2a484aeca0359d03143faddd3']
]
export const modelBytes=manifest.reduce((n,[,bytes])=>n+bytes,0)

function store(mode,operation,signal){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('mygent-speech',1)
    request.onupgradeneeded=()=>request.result.createObjectStore('models')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const db=request.result
      try{
        signal?.throwIfAborted()
        const tx=db.transaction('models',mode)
        const query=operation(tx.objectStore('models'))
        const cancel=()=>tx.abort()
        signal?.addEventListener('abort',cancel,{once:true})
        tx.oncomplete=tx.onabort=event=>{
          signal?.removeEventListener('abort',cancel)
          if(event.type==='complete')resolve(query.result)
          else reject(signal?.reason||tx.error||Error('Cannot save voice model.'))
        }
      }catch(e){reject(e)}
      finally{db.close()}
    }
  })
}
export const installed=async()=>!!await store('readonly',s=>s.getKey(revision))
export const readModel=()=>store('readonly',s=>s.get(revision))
export const removeModel=()=>store('readwrite',s=>s.clear())

export async function verify(response,bytes,hash,progress){
  if(!response.ok||!response.body)throw Error('Hugging Face returned HTTP '+response.status+'. Try again later.')
  const data=new Uint8Array(bytes)
  let used=0
  const reader=response.body.getReader()
  try{
    for(;;){
      const {value,done}=await reader.read()
      if(done)break
      if(used+value.length>bytes)throw Error('Unexpected model size.')
      data.set(value,used)
      used+=value.length
      progress?.(used)
    }
  }finally{await reader.cancel().catch(()=>{})}
  if(used!==bytes)throw Error('Incomplete model download.')
  const digest=crypto.subtle?new Uint8Array(await crypto.subtle.digest('SHA-256',data)):
    (await import('./engine-runtime.js')).sha256(data)
  if(Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')!==hash)
    throw Error('Voice model checksum mismatch.')
  return new Blob([data])
}

// Publish only a complete set of verified weights, tokenizer and configuration.
export async function installModel(signal,onProgress){
  const files={}
  let total=0
  for(const [path,bytes,hash] of manifest){
    signal.throwIfAborted()
    const url='https://huggingface.co/'+repo+'/resolve/'+revision+'/'+path
    const response=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',signal})
    files[path]=await verify(response,bytes,hash,n=>onProgress(total+n))
    total+=bytes
  }
  await store('readwrite',s=>s.put(files,revision),signal)
}
