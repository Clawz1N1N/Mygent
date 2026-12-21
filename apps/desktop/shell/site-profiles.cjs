// Only the local browser toolbar can select a profile. Never derive a Chromium
// partition from a URL, account name, chat command or sync record.
const {readFileSync,writeFileSync,renameSync,rmSync}=require('node:fs')
const {join}=require('node:path')
const {randomUUID}=require('node:crypto')
const defaultProfile=Object.freeze({id:'default',name:'Default'})
function label(value){
  if(typeof value!=='string'||!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.-]{0,31}$/u.test(value.trim()))
    throw Error('Use up to 32 letters, numbers, spaces, dots, underscores or hyphens.')
  return value.trim().normalize()
}
function profiles(root){
  const file=join(root,'browser-profiles.json')
  let items=[]
  function checked(rows){
    if(!Array.isArray(rows)||rows.length>8)throw Error('Up to eight test profiles.')
    const names=new Set(['default','personal']),ids=new Set()
    return rows.map(row=>{
      const name=label(row?.name)
      if(typeof row.id!=='string'||!/^([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.test(row.id)||ids.has(row.id))
        throw Error('Invalid browser profile.')
      if(names.has(name.toLowerCase()))throw Error('Choose another profile name.')
      ids.add(row.id)
      names.add(name.toLowerCase())
      return Object.freeze({id:row.id,name})
    })
  }
  try{items=checked(JSON.parse(readFileSync(file,'utf8')))}
  catch(error){if(error.code!=='ENOENT')items=null}
  const list=()=>[defaultProfile,...(items||[])]
  function save(rows){
    if(!items)throw Error('Repair browser-profiles.json before editing profiles.')
    const next=checked(rows),temp=file+'.'+randomUUID()
    try{
      writeFileSync(temp,JSON.stringify(next),{flag:'wx',mode:0o600})
      renameSync(temp,file)
      items=next
    }finally{rmSync(temp,{force:true})}
  }
  function partition(id){
    if(!list().some(item=>item.id===id))throw Error('Unknown test profile.')
    return 'persist:mygent-agent-'+id
  }
  return {
    list,partition,
    add(name){
      const id=randomUUID()
      save([...(items||[]),{id,name}])
      return id
    },
    remove(id){
      partition(id)
      if(id==='default')throw Error('Keep the default profile.')
      save(items.filter(row=>row.id!==id))
    }
  }
}
module.exports={profiles}
