// Number of agents and outstanding requests are different things. Allocate
// slots to actual work, not one Promise and prompt copy per planned task.
export async function runAgents(items,signal,run){
  const cores=globalThis.navigator?.hardwareConcurrency
  const slots=Number.isSafeInteger(cores)&&cores>0?cores+1:2
  const results=[]
  let next=0
  async function slot(){
    while(next<items.length&&!signal?.aborted){
      const i=next++
      try{results[i]={status:'fulfilled',value:await run(items[i],i)}}
      catch(reason){results[i]={status:'rejected',reason}}
    }
  }
  await Promise.all(Array.from({length:Math.min(slots,items.length)},slot))
  signal?.throwIfAborted()
  return results
}

// The GGUF runtime hosts a single inference at a time. Serialize only calls
// which could use it. Never hold this reservation while waiting for a peer.
export function turnInvoker(invoke){
  if(invoke.serializesLocalInference)return invoke
  let local=Promise.resolve()
  return args=>{
    args.signal?.throwIfAborted()
    if(!args.accounts.some(a=>a.provider==='local-hf'))return invoke(args)
    const result=local.then(()=>{args.signal?.throwIfAborted();return invoke(args)})
    local=result.catch(()=>{})
    return result
  }
}
