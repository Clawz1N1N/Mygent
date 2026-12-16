// Local-only execution. The download path accepts pinned public Hub artifacts, never code or URLs.
const digest=/^[a-f0-9]{64}$/;
const part=/^[a-zA-Z0-9_-][a-zA-Z0-9._+-]{0,191}$/;
export const maxBytes=3*1024**3;
export const validRepo=id=>typeof id==="string" && id.split("/").length===2 && id.split("/").every(p=>part.test(p));
export const modelId=file=>"gguf:"+file.sha256;

export function fileURL({id,sha},{path,bytes,sha256}) {
  if(!validRepo(id) || !/^[0-9a-f]{40}$/.test(sha) || !digest.test(sha256) ||
     !Number.isSafeInteger(bytes) || bytes<24 || typeof path!=="string" || path.length>512 ||
     !path.split("/").every(p=>part.test(p)) || !/\.gguf$/i.test(path) ||
     /(?:mmproj|\.split\.|-\d{5}-of-\d{5}\.|imatrix|adapter)/i.test(path)) {
    throw Error("Select a single GGUF file with revision, size and SHA-256.");
  }
  return "https://huggingface.co/"+id+"/resolve/"+sha+"/"+path.split("/").map(encodeURIComponent).join("/");
}

export function limitation(repo,file) {
  if(file.bytes>maxBytes) return "Over 3 GiB. Use an external runtime for this model.";
  if(!["llama","lfm2","lfm3","qwen2","qwen3","gemma","gemma2","gemma3","phi3","smollm3","mistral3","qwen35"].includes(repo.architecture))
    return "Unsupported architecture for local inference.";
  if(/(?:embedding|rerank|whisper|audio|omni|[-_]vl[-_]|vision)/i.test(repo.id))
    return "Local inference supports text chats only.";
  return "";
}

// A single IndexedDB transaction publishes the metadata and verified Blob together.
// Reading metadata does not materialize the blob's bytes in the JS heap.
function store(mode,operation,signal) {
  return new Promise((resolve,reject)=>{
    const open=indexedDB.open("mygent-gguf",1);
    open.onupgradeneeded=()=>open.result.createObjectStore("models",{keyPath:"id"});
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result;
      try {
        signal?.throwIfAborted();
        const tx=db.transaction("models",mode);
        const request=operation(tx.objectStore("models"));
        const abort=()=>tx.abort();
        signal?.addEventListener("abort",abort,{once:true});
        tx.onabort=tx.oncomplete=event=>{
          signal?.removeEventListener("abort",abort);
          if(event.type==="complete") resolve(request.result);
          else reject(signal?.reason || tx.error || Error("Could not save the model."));
        };
      } catch(e) { reject(e); }
      finally { db.close(); }
    };
  });
}

export async function installed() {
  if(!globalThis.indexedDB) return [];
  const rows=await store("readonly",s=>s.getAll());
  return rows.map(({blob,...meta})=>meta);
}
export async function localModels() {
  return (await installed()).map(({id,label})=>({id,label}));
}
export async function importGGUF(blob,onProgress) {
  if(!blob||!blob.name?.toLowerCase().endsWith('.gguf')||blob.size<24||blob.size>maxBytes)
    throw Error('Select a single GGUF model up to 3 GiB.')
  const header=new DataView(await blob.slice(0,24).arrayBuffer())
  if(header.getUint32(0)!==0x47475546||![2,3].includes(header.getUint32(4,true))||
     !header.getBigUint64(8,true))throw Error('Unsupported GGUF header.')
  const {sha256}=await import('./engine-runtime.js')
  const hash=sha256.create()
  for(let i=0;i<blob.size;i+=4194304){
    hash.update(new Uint8Array(await blob.slice(i,i+4194304).arrayBuffer()))
    onProgress?.(Math.min(i+4194304,blob.size)/blob.size)
  }
  const file={bytes:blob.size,path:blob.name,sha256:Array.from(hash.digest(),v=>v.toString(16).padStart(2,'0')).join('')}
  const id=modelId(file),label=blob.name.slice(0,-5).slice(0,150)
  await store('readwrite',s=>s.put({id,label,repo:{id:'Local/'+label.replaceAll('/','-'),local:true,downloads:0,likes:0},file,blob:blob.slice()}))
  window.dispatchEvent(new Event('mygent-models'))
  return id
}
export async function removeModel(id) {
  await store("readwrite",s=>s.delete(id));
  window.dispatchEvent(new Event("mygent-models"));
}

export async function verifiedBlob(stream,file,signal,onProgress) {
  const {sha256}=await import("./engine-runtime.js");
  const hash=sha256.create();
  let total=0,last=-Infinity;
  const verify=new TransformStream({
    transform(chunk,ctl) {
      signal?.throwIfAborted();
      total+=chunk.byteLength;
      if(total>file.bytes) throw Error("File exceeds the declared size.");
      hash.update(chunk);
      if(performance.now()-last>150 || total===file.bytes) {
        last=performance.now();
        onProgress?.(total,file.bytes);
      }
      ctl.enqueue(chunk);
    },
    flush() {
      signal?.throwIfAborted();
      const actual=Array.from(hash.digest(),b=>b.toString(16).padStart(2,"0")).join("");
      if(total!==file.bytes || actual!==file.sha256) throw Error("File size or SHA-256 mismatch.");
    }
  });
  const blob=await new Response(stream.pipeThrough(verify,{signal})).blob();
  if(await blob.slice(0,4).text()!=="GGUF") throw Error("Invalid GGUF.");
  return blob;
}

export const publicRequest={credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store"};
export async function downloadModel(repo,file,{signal,onProgress}={}) {
  const url=fileURL(repo,file);
  const reason=limitation(repo,file);
  if(reason) throw Error(reason);
  if(!globalThis.indexedDB || !globalThis.Worker || !globalThis.WebAssembly || !globalThis.TransformStream)
    throw Error("This requires WebAssembly, Streams and IndexedDB.");
  const space=await navigator.storage?.estimate?.().catch(()=>null);
  if(space && space.quota-space.usage<file.bytes) throw Error("Not enough space.");
  signal?.throwIfAborted();
  const res=await fetch(url,{...publicRequest,signal});
  if(!res.ok || !res.body) throw Error("Hugging Face · HTTP "+res.status);
  const blob=await verifiedBlob(res.body,file,signal,onProgress);
  const id=modelId(file), label=file.path.split("/").pop().replace(/\.gguf$/i,"");
  const {files,...info}=repo;
  await store("readwrite",s=>s.put({id,label,repo:info,file,blob}),signal);
  window.dispatchEvent(new Event("mygent-models"));
  return id;
}

let busy=false;
export async function localGenerate({model,messages,signal,onToken,onStatus,onUsage,maxTokens=768,choices}) {
  if(choices!==undefined&&(!Array.isArray(choices)||!choices.length||choices.length>64||
      choices.some(token=>typeof token!=="string"||!/^[a-z0-9_-]{1,24}$/i.test(token))))throw Error("Invalid decision choices");
  signal?.throwIfAborted();
  if(busy) throw Error("Local engine is busy.");
  busy=true;
  let engine;
  const stop=()=>engine?.exit().catch(()=>{});
  try {
    const item=await store("readonly",s=>s.get(model),signal);
    if(!item || item.blob.size!==item.file.bytes || modelId(item.file)!==model)
      throw Error("Install a model from the catalog.");
    onStatus?.("Loading model · "+item.label);
    const {Wllama}=await import("./engine-runtime.js");
    signal?.throwIfAborted();
    const noop=()=>{};
    engine=new Wllama({default:new URL("./engine.wasm",import.meta.url).href},{
      suppressNativeLog:true,logger:{debug:noop,log:noop,warn:noop,error:noop}
    });
    engine.setCompat({wasm:new URL("./engine-compat.wasm",import.meta.url).href});
    signal?.addEventListener("abort",stop,{once:true});
    await engine.loadModel([item.blob],{
      n_ctx:4096,n_batch:128,n_ubatch:128,n_gpu_layers:0,n_threads:1,
      rpc_workers:0,warmup:false,reasoning:false
    });
    signal?.throwIfAborted();
    onStatus?.("On device · "+item.label);
    let text="";
    await engine.createChatCompletion({
      messages:messages.map(({role,content})=>({role,content})),
      max_tokens:Number.isInteger(maxTokens)?Math.max(1,Math.min(768,maxTokens)):768,
      ...(choices?{grammar:"root ::= "+choices.map(token=>JSON.stringify(token)).join(" | ")+"\n"}:{}),
      temperature:choices?0:0.35,stream:true,stream_options:{include_usage:true},abortSignal:signal,
      chat_template_kwargs:{enable_thinking:false},
      onData(chunk) {
        if(chunk.usage) onUsage?.(chunk.usage);
        else if(chunk.timings?.predicted_n!=null)onUsage?.({
          prompt_tokens:chunk.timings.prompt_n,
          completion_tokens:chunk.timings.predicted_n
        });
        const delta=chunk.choices?.[0]?.delta?.content;
        if(typeof delta==="string" && !signal?.aborted) {
          text+=delta;
          onToken?.(delta);
        }
      }
    });
    signal?.throwIfAborted();
    if(!text.trim()) throw Error("No text returned by model.");
    if(choices&&!choices.includes(text.trim()))throw Error("Invalid decision");
    return text;
  } catch(error) {
    signal?.throwIfAborted();
    throw error;
  } finally {
    signal?.removeEventListener("abort",stop);
    await stop();
    busy=false;
  }
}
