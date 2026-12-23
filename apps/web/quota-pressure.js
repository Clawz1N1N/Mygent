import {budgetSnapshot,resetTime,scopes} from './budgets-ledger.js'
import {balanceFor} from './balance.js'

// Keep only turn-local readers. No account labels, keys, balances or profiles in prompts.
const readers=new WeakMap()
export function setQuotaReader(signal,read){
  if(read)readers.set(signal,{read,rates:new Map()})
  else readers.delete(signal)
}
export function observedRates(signal,id,api){
  readers.get(signal)?.rates.set(id,{api,at:Date.now()})
}

export function pressure(a,{session,balance,limits,rules=[],now=Date.now()}={}){
  const fresh=row=>row&&Number.isFinite(row.at)&&row.at<=now&&now-row.at<120000
  const samples=[]
  const add=(used,until,kind)=>{
    if(Number.isFinite(used)&&used>=0&&(!until||until>now))
      samples.push({used:Math.min(100,used),until:until||0,kind})
  }
  if(fresh(session)&&!session.error&&session.status){
    const status=session.status
    const model=(a.variants?.[a.reasoning]||a.model||'').toLowerCase()
    // Do not infer that a rate window for another model applies to this one.
    for(const group of [status,...(status.additional||[])]){
      if(group!==status&&(!model||group.name?.toLowerCase()!==model))continue
      for(const w of [group.primary,group.secondary]){
        if(w)add(w.usedPercent,w.resetsAt*1000,'subscription')
      }
    }
  }
  if(fresh(balance)&&Number.isFinite(balance.remaining)){
    if(balance.remaining<=0)add(100,0,'credit')
    else if(Number.isFinite(balance.total)&&balance.total>0)
      add((balance.total-balance.remaining)*100/balance.total,0,'credit')
  }
  if(fresh(limits))for(const w of limits.api){
    const until=resetTime(new Headers(),[{...w,remaining:0}],limits.at)
    if(w.limit>0&&(!w.reset||until))add((w.limit-w.remaining)*100/w.limit,until,'API')
  }
  const keys=scopes(a)
  for(const r of rules)if(r.until>now&&keys.includes(r.scope)){
    if(r.requests)add(r.calls*100/r.requests,r.until,'request')
    if(r.tokens)add(r.spent*100/r.tokens,r.until,'token')
  }
  return samples.sort((x,y)=>y.used-x.used||y.until-x.until)[0]
}

export async function quotaPlan(route,signal){
  const state=readers.get(signal)
  if(!state)return new Map()
  const {rules}=await budgetSnapshot()
  return new Map(route.map(a=>[a.id,pressure(a,{rules,limits:state.rates.get(a.id),
    session:state.read(a),balance:balanceFor(a)})]))
}

export function withPressure(history,p){
  if(!p||history[0].role!=='system')return history
  const left=Math.ceil((100-p.used)*100)/100
  const hint='\nHost estimate: '+left+'% of the tightest '+p.kind+' allowance remains.'+
    (p.used>=95?' Conserve quota. Finish the requested work now if possible. Otherwise preserve verified progress, pending actions and uncertainty for a successor. Never repeat an unresolved side effect. Keep the requested output format.':'')
  return [{role:'system',content:history[0].content+hint},...history.slice(1)]
}
