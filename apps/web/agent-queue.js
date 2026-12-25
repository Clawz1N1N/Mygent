// Number of agents and outstanding requests are different things. Allocate
// slots to actual work, not one Promise and prompt copy per planned task.
export async function runAgents(items,signal,run){
  const cores=globalThis.navigator?.hardwareConcurrency
  const slots=Number.isSafeInteger(cores)&&cores>0?cores+1:2
  const results=[]
  const resumed=[]
  let next=0,active=0,remaining=items.length
  signal?.throwIfAborted()
  if(!remaining)return results
  // A pending clarification needs no inference slot. Reacquire one on
  // wake-up so answering a whole batch cannot overload the provider.
  await new Promise(resolve=>{
    async function park(pending){
      active--
      pump()
      try{return await pending}
      finally{
        await new Promise(wake=>{resumed.push(wake);pump()})
      }
    }
    async function start(i){
      try{signal?.throwIfAborted();results[i]={status:'fulfilled',value:await run(items[i],i,park)}}
      catch(reason){results[i]={status:'rejected',reason}}
      finally{active--;remaining--;queueMicrotask(pump)}
    }
    function pump(){
      while(active<slots&&resumed.length){active++;resumed.shift()()}
      while(active<slots&&next<items.length&&!signal?.aborted){
        active++
        const i=next++
        queueMicrotask(()=>start(i))
      }
      if(!remaining||signal?.aborted&&remaining===items.length-next)resolve()
    }
    pump()
  })
  signal?.throwIfAborted()
  return results
}

// Only inference owns the GGUF runtime. A backup in a route must not lock
// the engine while a different provider is waiting for a quota or payment.
export function serialInference(invoke){
  let local=Promise.resolve()
  return args=>{
    const result=local.then(()=>{args.signal?.throwIfAborted();return invoke(args)})
    local=result.catch(()=>{})
    return result
  }
}

// Adapters without an engine-level queue still need turn-level exclusion.
export function turnInvoker(invoke){
  if(invoke.serializesLocalInference)return invoke
  const exclusive=serialInference(invoke)
  return args=>args.accounts.some(a=>a.provider==='local-hf')?exclusive(args):invoke(args)
}
