// Read-only billing endpoints. Never derive these URLs from model or chat text.
const cache=new Map()
const number=v=>typeof v==='number'&&Number.isFinite(v)?v:typeof v==='string'&&/^-?\d+(?:\.\d+)?$/.test(v)?Number(v):NaN
function endpoint(a){
  if(!a?.key||!a.id)return null
  const url=a.baseUrl?.replace(/\/+$/,'')
  if(a.provider==='deepseek'&&url==='https://api.deepseek.com/v1')return 'https://api.deepseek.com/user/balance'
  if(a.provider==='openrouter'&&url==='https://openrouter.ai/api/v1')return url+'/credits'
  return null
}
export function forgetBalance(id){cache.delete(id)}
export function balanceFor(a){
  const row=cache.get(a?.id)
  return row&&row.url===endpoint(a)&&Date.now()-row.at<90000?row.value:null
}
export function parseBalance(provider,response){
  if(provider==='deepseek'){
    const rows=response?.balance_infos
    if(!Array.isArray(rows)||!rows.length)return null
    const amounts=rows.map(r=>({currency:r.currency,remaining:number(r.total_balance)}))
    if(amounts.some(v=>!['CNY','USD'].includes(v.currency)||!Number.isFinite(v.remaining)))return null
    return {...(amounts.find(v=>v.remaining>0)||amounts[0]),amounts}
  }
  if(provider==='openrouter'){
    const data=response?.data
    const total=number(data?.total_credits),spent=number(data?.total_usage)
    if(![total,spent].every(n=>Number.isFinite(n)&&n>=0))return null
    return {currency:'USD',total,spent,remaining:total-spent}
  }
  return null
}
export async function refreshBalance(a,force=false,ids=[a?.id]){
  const url=endpoint(a)
  if(!url)return null
  const prev=cache.get(a.id)
  if(prev?.url===url&&(prev.pending||!force&&Date.now()-prev.at<60000)){
    for(const id of ids)cache.set(id,prev)
    return prev.pending||prev.value
  }
  const row={at:Date.now(),url,value:null}
  for(const id of ids)cache.set(id,row)
  row.pending=fetch(url,{credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
    signal:AbortSignal.timeout(8000),headers:{Authorization:'Bearer '+a.key}})
    .then(async r=>r.ok?parseBalance(a.provider,await r.json()):null)
    .then(value=>row.value=value&&{...value,at:row.at})
    .catch(()=>null).finally(()=>{row.pending=null})
  return row.pending
}
