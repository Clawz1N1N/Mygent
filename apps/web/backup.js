import {snapshot as sanitize} from './store.js'
const enc=new TextEncoder()
const format='mygent-archive-v1'
export const b64=bytes=>{
  const chunks=[]
  for(let i=0;i<bytes.length;i+=8192)chunks.push(String.fromCharCode(...bytes.subarray(i,i+8192)))
  return btoa(chunks.join(''))
}
export const un64=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0))
async function derive(pass,salt){
  if(typeof pass!=='string'||pass.length<12)throw Error('Введіть пароль від 12 символів')
  const material=await crypto.subtle.importKey('raw',enc.encode(pass),'PBKDF2',false,['deriveKey'])
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},
     material,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
}
export function payload(snapshot){
  if(snapshot?.version!==1 || !Array.isArray(snapshot.chats))throw Error('Невідома версія даних')
  const bytes=enc.encode(JSON.stringify(sanitize(snapshot.chats)))
  if(bytes.length>6*1024*1024-1024)throw Error('Перевищено обсяг архіву')
  return bytes
}
export async function encrypt(snapshot,pass){
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12))
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(format)},await derive(pass,salt),payload(snapshot))
  return JSON.stringify({format,salt:b64(salt),iv:b64(iv),ciphertext:b64(new Uint8Array(data))})
}
export async function decrypt(input,pass){
  if(typeof input!=='string'||input.length>8388608)throw Error('Ліміт архіву 8 MiB')
  const doc=JSON.parse(input)
  if(doc.format!==format||un64(doc.iv).length!==12||un64(doc.salt).length!==16)throw Error('Невідомий формат архіву')
  const key=await derive(pass,un64(doc.salt))
  try {
    const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:un64(doc.iv),additionalData:enc.encode(format)},key,un64(doc.ciphertext))
    return JSON.parse(new TextDecoder().decode(raw))
  }catch{throw Error('Пароль не підходить або дані пошкоджені')}
}
export function download(filename,text){
  if(window.MygentAndroid?.saveText)return window.MygentAndroid.saveText(filename,text)
  if(window.webkit?.messageHandlers?.mygentSave)return window.webkit.messageHandlers.mygentSave.postMessage({filename,text})
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([text],{type:'application/json'}))
  link.download=filename
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}
