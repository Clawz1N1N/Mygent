// Experimental WebRTC data channel. Authenticate the transcript on both screens.
import {validateFiles} from './peer-files.js'
import {hybrid} from './pq.js'
import {b64,un64,payload} from './backup.js'
const enc=new TextEncoder(), protocol='mygent-webrtc-v1', chunk=12288
function parse(text,type){
  if(text.length>65536)throw Error('Invitation too large')
  const d=JSON.parse(text)
  if(d.protocol!==protocol||d.type!==type||typeof d.sdp!=='string'||typeof d.key!=='string'
     ||!Number.isSafeInteger(d.expires)||Date.now()>d.expires||d.expires>Date.now()+610000
     ||un64(d.key).length!==(type==='offer'?1216:1120))throw Error('Check code type and expiry')
  return d
}
export async function channelKeys(secret,a,b){
  const salt=await crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify([protocol,a.sdp,a.key,a.expires,b.sdp,b.key,b.expires])))
  const material=await crypto.subtle.importKey('raw',secret,'HKDF',false,['deriveBits','deriveKey'])
  secret.fill(0)
  const info=name=>({name:'HKDF',hash:'SHA-256',salt,info:enc.encode(protocol+'/'+name)})
  const key=name=>crypto.subtle.deriveKey(info(name),material,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  const code=new Uint8Array(await crypto.subtle.deriveBits(info('compare'),material,96))
  return {code:Array.from(code,b=>b.toString(16).padStart(2,'0')).join('').match(/.{4}/g).join(' '),
    forward:await key('forward'),backward:await key('backward')}
}
function nonce(n){
  const iv=new Uint8Array(12)
  new DataView(iv.buffer).setBigUint64(4,BigInt(n))
  return iv
}
export class Peer {
  constructor({status,compare,receive,receiveFile,receiveLive,tunnel}){
    if(!tunnel&&!globalThis.RTCPeerConnection)throw Error('WebRTC unavailable')
    Object.assign(this,{status,compare,receive,receiveFile,receiveLive,out:0,inc:0,parts:[]})
    if(tunnel){
      this.tunnel=tunnel.id
      this.dc=tunnel
    }else{
      this.pc=new RTCPeerConnection({iceServers:[]})
      this.dc=this.pc.createDataChannel('mygent',{negotiated:true,id:0,ordered:true})
      this.pc.onconnectionstatechange=()=>{
        clearTimeout(this.grace)
        const lost=()=>{
          if(this.closed)return
          this.close()
          status('Connection lost. Check the route and create a new invitation.')
        }
        if(this.pc.connectionState==='failed')lost()
        if(this.pc.connectionState==='disconnected'){
          this.status('Network interrupted · reconnecting…')
          this.grace=setTimeout(lost,15000)
        }else if(this.pc.connectionState==='connected')this.update()
      }
    }
    this.dc.binaryType='arraybuffer'
    this.dc.onopen=()=>this.update()
    this.dc.onclose=this.dc.onerror=()=>this.close()
    let pending=Promise.resolve()
    this.dc.onmessage=e=>{pending=pending.then(()=>this.read(e.data)).catch(()=>this.close())}
    this.timeout=setTimeout(()=>{if(!this.ready)this.close()},600000)
  }
  async description(description,key){
    if(this.tunnel)return {protocol,type:description.type,sdp:'mygent-route-v1/'+this.tunnel,key:b64(key),expires:Date.now()+600000}
    await this.pc.setLocalDescription(description)
    const deadline=Date.now()+15000
    while(this.pc.iceGatheringState!=='complete'){
      if(Date.now()>deadline||this.closed)throw Error('Route discovery timed out')
      await new Promise(r=>setTimeout(r,50))
    }
    const {type,sdp}=this.pc.localDescription
    return {protocol,type,sdp,key:b64(key),expires:Date.now()+600000}
  }
  async offer(){
    this.pair=hybrid.keygen()
    this.invite=await this.description(this.tunnel?{type:'offer'}:await this.pc.createOffer(),this.pair.publicKey)
    return JSON.stringify(this.invite)
  }
  async remoteDescription(d){
    if(!this.tunnel)return this.pc.setRemoteDescription({type:d.type,sdp:d.sdp})
    if(d.sdp!=='mygent-route-v1/'+this.tunnel)throw Error('Different route')
  }
  async answer(text){
    const a=parse(text,'offer')
    const {cipherText,sharedSecret}=hybrid.encapsulate(un64(a.key))
    await this.remoteDescription(a)
    const b=await this.description(this.tunnel?{type:'answer'}:await this.pc.createAnswer(),cipherText)
    this.setup(await channelKeys(sharedSecret,a,b),false)
    return JSON.stringify(b)
  }
  async finish(text){
    const b=parse(text,'answer')
    if(!this.invite||this.invite.expires<Date.now()||this.tx)throw Error('Create a new invitation')
    const secret=hybrid.decapsulate(un64(b.key),this.pair.secretKey)
    this.pair.secretKey.fill(0)
    await this.remoteDescription(b)
    this.setup(await channelKeys(secret,this.invite,b),true)
  }
  setup(keys,initiator){
    this.tx=initiator?keys.forward:keys.backward
    this.rx=initiator?keys.backward:keys.forward
    this.compare(keys.code)
    this.update()
  }
  update(){
    if(this.closed)return
    if(!this.tx||this.dc.readyState!=='open'){this.status('Waiting for a direct connection…');return}
    this.ready=this.local&&this.remote
    this.status(this.ready?'Connected · ML-KEM-768 + X25519':
      this.local?'Waiting for peer confirmation':'Compare both screen codes')
  }
  async confirm(){
    if(!this.tx||this.dc.readyState!=='open')throw Error('Channel not open yet')
    if(this.local)return
    this.local=true
    await this.write(new Uint8Array([0]))
    this.update()
  }
  async write(data){
    await this.dc.send(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce(this.out++)},this.tx,data))
  }
  async send(snapshot){
    return this.sendBytes(payload(snapshot),1)
  }
  async sendFile(file){
    if(!file||file.size>5*1024**2)throw Error('Choose a file up to 5 MiB')
    validateFiles([{path:file.name.normalize('NFC'),size:file.size}],false)
    const name=enc.encode(file.name)
    if(name.length>255||!name.length)throw Error('Shorten the file name')
    const bytes=new Uint8Array(1+name.length+file.size)
    bytes[0]=name.length
    bytes.set(name,1)
    bytes.set(new Uint8Array(await file.arrayBuffer()),name.length+1)
    return this.sendBytes(bytes,3)
  }
  async sendLive(packet){
    const data=enc.encode(JSON.stringify(packet))
    if(!data.length||data.length>32768)throw Error('Live packet too large')
    return this.sendBytes(data,5)
  }
  async sendBytes(data,type){
    if(!this.ready||this.closed)throw Error('Disconnected')
    if((this.queued||0)>=12)throw Error('Transfer queue full')
    this.queued=(this.queued||0)+1
    const next=(this.outgoing||Promise.resolve()).then(()=>this.transfer(data,type))
    this.outgoing=next.catch(()=>{})
    try{await next}finally{this.queued--}
  }
  async transfer(data,type){
    if(!this.ready||this.busy)throw Error('Confirm codes on both devices')
    this.busy=true
    try{
      for(let start=0;start<data.length;start+=chunk){
        while(this.dc.bufferedAmount>262144){
          if(this.closed)throw Error('Channel closed')
          await new Promise(r=>setTimeout(r,20))
        }
        const bytes=data.subarray(start,start+chunk)
        const packet=new Uint8Array(bytes.length+1)
        packet[0]=start+chunk>=data.length?type+1:type
        packet.set(bytes,1)
        await this.write(packet)
      }
    }catch(e){this.close();throw e}
    finally{this.busy=false}
  }
  async read(bytes){
    if(!this.rx||!(bytes instanceof ArrayBuffer)||bytes.byteLength>chunk+17)throw Error()
    const data=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:nonce(this.inc++)},this.rx,bytes))
    if(data.length===1&&data[0]===0&&!this.remote){this.remote=true;this.update();return}
    if(!this.ready||data.length<2||![1,2,3,4,5,6].includes(data[0]))throw Error()
    const file=Math.floor((data[0]-1)/2),last=data[0]%2===0
    if(this.parts.length&&this.file!==file)throw Error()
    this.file=file
    if(this.parts.length>=512||(!last&&data.length!==chunk+1))throw Error()
    this.parts.push(data.slice(1))
    if(last){
      const blob=new Blob(this.parts)
      this.parts=[]
      if(file===2){
        if(blob.size>32768)throw Error()
        this.receiveLive?.(JSON.parse(await blob.text()))
        return
      }
      if(!file)return this.receive(JSON.parse(await blob.text()))
      const n=new Uint8Array(await blob.slice(0,1).arrayBuffer())[0]
      if(!n||n+1>blob.size||blob.size-n-1>5*1024**2)throw Error()
      const name=(await blob.slice(1,1+n).text()).replace(/[^\p{L}\p{N}_. -]/gu,'_')
      try{validateFiles([{path:name,size:blob.size-n-1}],false)}catch{return}
      await this.receiveFile(name,blob.slice(1+n,blob.size,'application/octet-stream'))
    }
  }
  close(){
    if(this.closed)return
    this.closed=true;this.ready=false
    this.pair?.secretKey.fill(0)
    this.rx=this.tx=null
    this.parts=[]
    clearTimeout(this.timeout)
    clearTimeout(this.grace)
    this.dc.close();this.pc?.close()
    this.status('Channel closed')
  }
}
