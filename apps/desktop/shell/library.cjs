const {readFileSync,writeFileSync,renameSync,rmSync}=require('node:fs')
const {join}=require('node:path')
const {randomUUID}=require('node:crypto')

const engines={
  duckduckgo:'https://duckduckgo.com/?q=',google:'https://www.google.com/search?q=',
  brave:'https://search.brave.com/search?q=',bing:'https://www.bing.com/search?q=',
  ecosia:'https://www.ecosia.org/search?q='
}
function valid(value){
  const url=new URL(value)
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname.replace(/\.$/,''))
  if(url.username||url.password||!(url.protocol==='https:'||local&&url.protocol==='http:')||
    local&&['17347','17349'].includes(url.port))throw Error('Choose a public HTTPS site or another local development server.')
  return url
}
function destination(value,engine){
  const text=String(value).trim()
  if(!text||text.length>8192)throw Error('Enter an address or search query.')
  if(!Object.hasOwn(engines,engine))throw Error('Unknown search engine.')
  if(/^https?:\/\//i.test(text))return valid(text).href
  if(/^(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(text))return valid('http://'+text).href
  if(/^[a-z][a-z+.-]*:/i.test(text))throw Error('Unsupported address.')
  return /\s/.test(text)||!text.includes('.')?engines[engine]+encodeURIComponent(text):valid('https://'+text).href
}
function bookmark(value){
  if(typeof value?.url!=='string'||value.url.length>2048||typeof value.title!=='string')throw Error('Invalid bookmark.')
  const url=valid(value.url)
  // Keep direct navigation and search results, never store URL fragments or auth callbacks.
  url.hash=''
  for(const key of url.searchParams.keys()){
    if(/token|auth|pass|secret|session|signature|api[_-]?key|^key$|^code$|^state$|^sig$/i.test(key))
      throw Error('Choose a public page without sign-in parameters.')
  }
  if(url.href.length>2048)throw Error('Bookmark address is too long.')
  return {url:url.href,title:value.title.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,120)||url.hostname}
}
function normalize(input){
  if(!Array.isArray(input?.bookmarks)||input.bookmarks.length>300||!['home','always','never'].includes(input.bar)||
    typeof input.engine!=='string'||!Object.hasOwn(engines,input.engine))throw Error('Invalid browser settings or bookmark limit exceeded.')
  const bookmarks=input.bookmarks.map(bookmark)
  if(new Set(bookmarks.map(b=>b.url)).size!==bookmarks.length)throw Error('Duplicate bookmark.')
  return {bookmarks,bar:input.bar,engine:input.engine}
}
function library(root){
  const file=join(root,'browser-library.json')
  let current={bookmarks:[],bar:'home',engine:'duckduckgo'}
  try{current=normalize(JSON.parse(readFileSync(file,'utf8')))}
  catch(err){if(err.code!=='ENOENT')console.warn('Browser library could not be loaded.')}
  return input=>{
    if(input!==undefined){
      const next=normalize(input)
      const temp=file+'.'+randomUUID()
      try{
        writeFileSync(temp,JSON.stringify(next),{flag:'wx',mode:0o600})
        renameSync(temp,file)
        current=next
      }finally{rmSync(temp,{force:true})}
    }
    return current
  }
}
module.exports={library,bookmark,normalize,valid,destination}
