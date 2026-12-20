const {isIP,BlockList}=require('node:net')
const {lookup}=require('node:dns')
const https=require('node:https')
const {writeFile,rm}=require('node:fs/promises')
const {createWriteStream}=require('node:fs')
const {pipeline}=require('node:stream/promises')
const {Transform}=require('node:stream')

const adHosts=new Set([
  'doubleclick.net','googlesyndication.com','googleadservices.com','googletagservices.com','adservice.google.com',
  'adnxs.com','adsrvr.org','taboola.com','outbrain.com','pubmatic.com','rubiconproject.com','openx.net',
  'amazon-adsystem.com','ads-twitter.com','advertising.com','criteo.com','criteo.net','adform.net',
  'adroll.com','adtechus.com','adzerk.net','casalemedia.com','demdex.net','moatads.com','smartadserver.com',
  'scorecardresearch.com','quantserve.com','yieldmo.com','teads.tv','ads.linkedin.com','ads.yahoo.com'
])
function blocked(url,hosts=adHosts){
  let host=url.hostname.replace(/\.$/,'')
  while(host.includes('.')){
    if(hosts.has(host))return true
    host=host.slice(host.indexOf('.')+1)
  }
  return false
}
// Local EasyList-style imports support plain host anchors only. Ignore exceptions,
// cosmetic rules and scripts rather than evaluating untrusted expressions.
function parseHosts(text){
  const set=new Set(adHosts)
  for(const line of text.split(/\r?\n/)){
    const match=/^\|\|([a-z0-9-]+(?:\.[a-z0-9-]+)+)\^$/i.exec(line.trim())
    if(match&&match[1].length<254)set.add(match[1].toLowerCase())
    if(set.size>=100000)break
  }
  return set
}
const privateRanges=new BlockList()
for(const [base,n] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],
  ['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],
  ['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]])
  privateRanges.addSubnet(base,n)
const mediaTypes=new Map(Object.entries({
  'image/jpeg':'jpg','image/png':'png','image/gif':'gif','image/avif':'avif','image/webp':'webp',
  'audio/mpeg':'mp3','audio/wav':'wav','audio/mp4':'m4a','audio/ogg':'ogg','audio/webm':'webm',
  'video/mp4':'mp4','video/webm':'webm','video/ogg':'ogv'
}))
function mediaURL(input){
  if(typeof input!=='string'||input.length>2048)return
  try{
    const u=new URL(input)
    if(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&
      !isIP(u.hostname)&&!u.hostname.startsWith('[')&&u.hostname.includes('.')&&
      !/\.(?:localhost|local|internal|home|lan)\.?$/i.test(u.hostname))return u
  }catch{}
}
function mediaSources(){
  const out=new Map()
  for(const el of document.querySelectorAll('img,video,audio,video source,audio source')){
    const url=el.currentSrc||el.src
    if(!url||url.length>2048||!url.startsWith('https://'))continue
    out.set(url,{type:el.closest('video')?'Video':el.closest('audio')?'Audio':'Image',url})
    if(out.size>=250)break
  }
  return [...out.values()]
}
async function collect(w){
  const list=await w.executeJavaScriptInIsolatedWorld(204,[{code:'('+mediaSources.toString()+')()'}])
  return list.filter(item=>mediaURL(item.url))
}
// Use public HTTPS only, no cookies, redirects or ambient browser credentials.
// Validate the exact address used by the connection, even if DNS changes.
function fetchMedia(url){
  return new Promise((resolve,reject)=>{
    const request=https.get(url,{agent:false,family:4,signal:AbortSignal.timeout(90000),
      lookup:(host,opts,cb)=>lookup(host,{family:4},(err,ip)=>{
        if(err||!ip||privateRanges.check(ip))return cb(Error('Unavailable address'))
        cb(null,ip,4)
      })
    },resolve)
    request.once('error',reject)
  })
}
async function saveMedia(dialog,win,item){
  const url=mediaURL(item?.url)
  if(!url)throw Error('Select a public media file.')
  const response=await fetchMedia(url)
  response.on('error',()=>{})
  const ext=mediaTypes.get(response.headers['content-type']?.split(';')[0].trim().toLowerCase())
  const max=100*1024*1024
  try{
    if(response.statusCode!==200||!ext||Number(response.headers['content-length'])>max)
      throw Error('Direct public media up to 100 MiB only.')
    const {filePath}=await dialog.showSaveDialog(win,{title:'Save media from '+url.hostname,
      defaultPath:'Mygent-media.'+ext,filters:[{name:'Media',extensions:[ext]}]})
    if(!filePath)return
    if(!filePath.toLowerCase().endsWith('.'+ext))throw Error('Keep the suggested extension.')
    let remaining=max,created=false
    const output=createWriteStream(filePath,{flags:'wx',mode:0o600})
    output.on('open',()=>{created=true})
    try{
      await pipeline(response,new Transform({transform(chunk,enc,cb){
        remaining-=chunk.length
        if(remaining<0)return cb(Error('File exceeds 100 MiB'))
        cb(null,chunk)
      }}),output)
    }catch(err){
      if(created)await rm(filePath,{force:true})
      throw err
    }
  }finally{response.destroy()}
}
async function saveSource(dialog,win,w){
  const url=w.getURL()
  const {filePath}=await dialog.showSaveDialog(win,{title:'Save rendered HTML as text',
    defaultPath:'Mygent-page.html.txt',filters:[{name:'HTML source text',extensions:['txt']}]})
  if(!filePath)return
  if(!filePath.toLowerCase().endsWith('.txt'))throw Error('Use a .txt extension for untrusted markup.')
  if(w.isDestroyed()||w.getURL()!==url)throw Error('Page changed.')
  const code=await w.executeJavaScriptInIsolatedWorld(204,[{code:'document.documentElement.outerHTML.slice(0,10000001)'}])
  if(code.length>10000000||w.isDestroyed()||w.getURL()!==url)throw Error('Page changed or exceeds the size limit.')
  await writeFile(filePath,code,{flag:'wx',mode:0o600})
}
module.exports={blocked,parseHosts,mediaURL,collect,saveMedia,saveSource}
