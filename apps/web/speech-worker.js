import {pipeline,env} from './speech-runtime.js'
import {readModel,starter} from './speech-model.js'

// One short recording per worker. Releasing the worker frees the sessions and audio.
self.onmessage=async({data:{audio,language,model=starter}})=>{
  try{
    const {repo,revision}=model
    const files=await readModel(revision)
    if(!files)throw Error('Missing model')
    const prefix='/models/'+repo+'/'
    env.useBrowserCache=false
    env.allowRemoteModels=false
    env.allowLocalModels=true
    env.localModelPath='/models/'
    env.useCustomCache=true
    env.customCache={
      async match(path){
        const name=path.slice(prefix.length)
        if(!path.startsWith(prefix)||!Object.hasOwn(files,name))return
        const blob=files[name]
        return new Response(blob,{headers:{'content-length':String(blob.size)}})
      },
      async put(){throw Error('Read only')}
    }
    const wasm=env.backends.onnx.wasm
    wasm.numThreads=1
    wasm.proxy=false
    wasm.wasmPaths={wasm:new URL('./speech-runtime.wasm',import.meta.url).href,
      mjs:new URL('./speech-onnx.js',import.meta.url).href}
    const transcribe=await pipeline('automatic-speech-recognition',repo,{
      revision,device:'wasm',dtype:'q8',local_files_only:true
    })
    const multilingual=JSON.parse(await files['generation_config.json'].text()).is_multilingual
    const options=multilingual?{language:language||undefined,task:'transcribe'}:{}
    const result=await transcribe(audio,{...options,max_new_tokens:160})
    self.postMessage({text:result.text.trim()})
  }catch(error){
    self.postMessage({error:error.message})
  }
}
