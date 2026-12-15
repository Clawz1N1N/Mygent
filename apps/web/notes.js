const terms=text=>text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)??[]
const lines=value=>value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean)

// Rank only notes explicitly written in the current trust scopes. Pinned lines
// start with !. Never build a global index from conversation transcripts.
export function retrieve(scopes,query){
  const docs=[],seen=new Set(),df=new Map()
  const keys=new Set(terms(query))
  for(const [scope,value] of scopes){
    for(const line of lines(value)){
      const pin=line.startsWith('!')
      const text=line.slice(+pin).trim()
      const id=text.normalize('NFKC').toLowerCase()
      if(!text||seen.has(id))continue
      seen.add(id)
      const tokens=terms(text),freq=new Map()
      for(const t of tokens)freq.set(t,(freq.get(t)||0)+1)
      for(const t of freq.keys())df.set(t,(df.get(t)||0)+1)
      docs.push({scope,text,pin,freq,len:tokens.length,id})
    }
  }
  const n=docs.length,avg=docs.reduce((a,d)=>a+d.len,0)/n||1
  for(const doc of docs){
    doc.score=0
    for(const k of keys){
      const tf=doc.freq.get(k)
      if(tf)doc.score+=Math.log(1+(n-df.get(k)+.5)/(df.get(k)+.5))*tf*2.2/(tf+1.2*(.25+.75*doc.len/avg))
      else if(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Thai}]/u.test(k)&&k.length>1&&doc.id.includes(k))doc.score+=.5
    }
  }
  const result=[]
  let bytes=0
  for(const {scope,text,score,pin} of docs.sort((a,b)=>b.pin-a.pin||b.score-a.score)){
    if(!pin&&!score)continue
    const row='['+scope+'] '+text
    const size=new TextEncoder().encode(row).length+1
    if(bytes+size>8000)continue
    result.push(row)
    bytes+=size
    if(result.length===16)break
  }
  return result.join('\n')
}

export function noteCommand(input,scopes){
  const match=input.trim().match(/^\/(remember|recall|forget)(?:\s+@(project|all|chat)\b)?(?:\s+([\s\S]*))?$/u)
  if(!match)return
  const [,verb,scope,raw='']=match,query=raw.trim()
  const origin=scopes.find(([s])=>s===(scope||'chat'))
  if(!origin)throw Error('Move this chat to a project first.')
  if(verb==='recall'){
    const selected=scope?[origin]:scopes
    return {message:(query?retrieve(selected,query):selected.flatMap(([s,value])=>lines(value).map(v=>'['+s+'] '+v)).join('\n'))||'No notes found.'}
  }
  if(!query||query.includes('\n'))throw Error('Use one line per note.')
  const notes=new Set(lines(origin[1]))
  if(verb==='remember')notes.add(query)
  else if(!notes.delete(query))return {message:'No exact match.'}
  const value=[...notes].join('\n')
  if(value.length>16000)throw Error('This memory is full. Edit notes in Memory.')
  return {scope:origin[0],value,message:(verb==='remember'?'Saved':'Removed')+' · '+origin[0]}
}
