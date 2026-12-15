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
    throw Error("Потрібен один повний файл GGUF із версією, розміром і SHA-256.");
  }
  return "https://huggingface.co/"+id+"/resolve/"+sha+"/"+path.split("/").map(encodeURIComponent).join("/");
}

export function limitation(repo,file) {
  if(file.bytes>maxBytes) return "Понад 3 ГіБ. Для цієї моделі потрібен зовнішній рушій.";
  if(!["llama","lfm2","lfm3","qwen2","qwen3","gemma","gemma2","gemma3","phi3","smollm3","mistral3","qwen35"].includes(repo.architecture))
    return "Ця архітектура не входить до списку локального чату.";
  if(/(?:embedding|rerank|whisper|audio|omni|[-_]vl[-_]|vision)/i.test(repo.id))
    return "Локальний рушій призначено для текстових чатів.";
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
          else reject(signal?.reason || tx.error || Error("Не вдалося зберегти модель."));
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
      if(total>file.bytes) throw Error("Розмір перевищує заявлений.");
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
      if(total!==file.bytes || actual!==file.sha256) throw Error("Розмір або SHA-256 файлу не збігається.");
    }
  });
  const blob=await new Response(stream.pipeThrough(verify,{signal})).blob();
  if(await blob.slice(0,4).text()!=="GGUF") throw Error("Файл не у форматі GGUF.");
  return blob;
}

export const publicRequest={credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store"};
export async function downloadModel(repo,file,{signal,onProgress}={}) {
  const url=fileURL(repo,file);
  const reason=limitation(repo,file);
  if(reason) throw Error(reason);
  if(!globalThis.indexedDB || !globalThis.Worker || !globalThis.WebAssembly || !globalThis.TransformStream)
    throw Error("Потрібен сучасний браузер із WebAssembly, Streams та IndexedDB.");
  const space=await navigator.storage?.estimate?.().catch(()=>null);
  if(space && space.quota-space.usage<file.bytes) throw Error("Бракує вільного місця.");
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
export async function localGenerate({model,messages,signal,onToken,onStatus,onUsage,maxTokens=768}) {
  signal?.throwIfAborted();
  if(busy) throw Error("Локальний рушій зайнятий.");
  busy=true;
  let engine;
  const stop=()=>engine?.exit().catch(()=>{});
  try {
    const item=await store("readonly",s=>s.get(model),signal);
    if(!item || item.blob.size!==item.file.bytes || modelId(item.file)!==model)
      throw Error("Встановіть модель із каталогу.");
    onStatus?.("Завантажую в пам’ять · "+item.label);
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
    onStatus?.("На пристрої · "+item.label);
    let text="";
    await engine.createChatCompletion({
      messages:messages.map(({role,content})=>({role,content})),
      max_tokens:Number.isInteger(maxTokens)?Math.max(1,Math.min(768,maxTokens)):768,
      temperature:0.35,stream:true,stream_options:{include_usage:true},abortSignal:signal,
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
    if(!text.trim()) throw Error("Модель не повернула текст.");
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
