use super::*;
use wasm_bindgen::{closure::Closure, prelude::*};

#[wasm_bindgen(inline_js = r#"
let session
export function disconnect(){
 const old=session
 session=undefined
 old?.peer?.close()
}
export async function launch(op,text,callback){
 if(op!=='finish'){
   disconnect()
   session={callback}
 }
 const current=session
 const emit=(type,value='')=>{if(current&&session===current)current.callback(type,value)}
 try{
   if(op==='finish'){await current.peer.finish(text);return}
   const {Peer}=await import(new URL('./mesh.js',document.baseURI).href)
   if(session!==current)return
   const peer=current.peer=new Peer({
     status:msg=>{
       if(msg==='Channel closed')emit('closed')
       else if(current.peer?.pc?.connectionState==='disconnected'){
         if(!current.interrupted)emit('suspend-controls')
         current.interrupted=true
         emit('notice','Network interrupted · reconnecting for up to 15 seconds…')
       }
       else if(current.peer?.ready){
         if(current.interrupted)emit('resume-controls')
         if(current.interrupted)emit('notice','Reconnected · ML-KEM-768 + X25519')
         current.interrupted=false
         emit('ready')
       }
       else if(current.code&&current.peer?.dc?.readyState==='open')emit('compare',current.code)
     },
     compare:code=>{current.code=code},
     receiveLive:packet=>{
       if(current.peer?.ready&&packet?.v===1&&packet.type==='hello'&&typeof packet.name==='string'&&packet.name.length<=40)
         {emit('name',packet.name);if(packet.runeSync===1)emit('sync-support',packet.runePortable===1&&packet.runeTasks===1?'portable':packet.runeTasks===1?'tasks':packet.runeActivity===1?'yes':'no')}
     },
     receive:archive=>{
       if(archive?.runeSync===1&&current.peer?.ready)emit('sync',JSON.stringify(archive.packet))
       else emit('in',JSON.stringify(archive))
     },
     receiveFile:async(name,blob)=>{
       if(!current.peer?.ready||blob.size>5*1024*1024)return
       const {b64}=await import(new URL('./backup.js',document.baseURI).href)
       emit('file',name+':'+b64(new Uint8Array(await blob.arrayBuffer())))
     }
   })
   emit('offer',op==='offer'?await peer.offer():await peer.answer(text))
 }catch{emit('closed')}
}
export async function synchronize(text){
 const current=session
 try{
   if(!current?.peer?.ready)throw Error()
   const packet=JSON.parse(text)
   await current.peer.sendBytes(new TextEncoder().encode(JSON.stringify({runeSync:1,packet})),1)
 }catch{if(current&&session===current)current.callback('closed','')}
}
export async function sendfile(name,bytes){
 const current=session
 try{
   await current.peer.sendFile(new File([bytes],name))
   if(session===current)current.callback('sent','')
 }catch{if(session===current)current.callback('notice','File transfer failed. Check connection and file name.')}
}
export async function transmit(text,name){
 const current=session
 try{
   if(name){await current.peer.sendLive({v:1,type:'hello',name,runeSync:1,runeActivity:1,runeTasks:1,runePortable:1,tools:[],prompts:false});return}
   if(!text){await current.peer.confirm();return}
   await current.peer.send(JSON.parse(text))
   if(session===current)current.callback('sent','')
 }catch{if(session===current)current.callback('closed','')}
}
"#)]
extern "C" {
    pub(super) fn disconnect();
    fn launch(op: &str, text: &str, callback: &JsValue);
    fn sendfile(name: &str, bytes: &[u8]);
    fn transmit(text: &str, name: &str);
    fn synchronize(text: &str);
}
pub(super) fn send(command: Command) {
    match command {
        Command::Sync(data) => synchronize(std::str::from_utf8(&data).unwrap()),
        Command::Confirm => transmit("", ""),
        Command::Name(name) => transmit("", &name),
        Command::Send(data) if data.first() == Some(&files::MAGIC) => {
            if let Some((name, bytes)) = files::unpack(&data) {
                sendfile(name, bytes)
            }
        }
        Command::Send(data) => transmit(std::str::from_utf8(&data).unwrap(), ""),
    }
}
impl State {
    pub(super) fn web_link(&mut self, op: &str) {
        let d = &mut self.devices;
        let text = d.input.text.trim().to_owned();
        if op != "finish" {
            d.end();
            d.running = true;
            d.mirror.inviter = op == "offer";
            let epoch = d.epoch;
            let handle = self.handle.clone();
            d.hook = Some(Closure::new(move |key: String, value: String| {
                handle.update(move |s, _| {
                    if s.devices.epoch != epoch {
                        return;
                    }
                    let event = match key.as_str() {
                        "offer" => Event::Offer(value),
                        "compare" => Event::Compare(value),
                        "ready" => Event::Ready { names: true },
                        "name" => Event::Name(value),
                        "file" => {
                            use base64::prelude::*;
                            let Some((name, b64)) = value.split_once(':') else {
                                return;
                            };
                            let Ok(bytes) = BASE64_STANDARD.decode(b64) else {
                                return;
                            };
                            match files::encode(name, &bytes) {
                                Ok(data) => Event::Received(data),
                                Err(e) => {
                                    s.devices.status = e;
                                    return;
                                }
                            }
                        }
                        "in" => Event::Received(value.into_bytes()),
                        "sent" => Event::Sent,
                        "sync-support" => Event::SupportsSync {
                            subscriptions: false,
                            activity: matches!(value.as_str(), "yes" | "tasks" | "portable"),
                            tasks: matches!(value.as_str(), "tasks" | "portable"),
                            portable: value == "portable",
                        },
                        "sync" => Event::Sync(value.into_bytes()),
                        "suspend-controls" => return s.suspend_controls(true),
                        "resume-controls" => return s.suspend_controls(false),
                        "notice" => {
                            s.devices.status = value;
                            return;
                        }
                        _ => Event::Closed,
                    };
                    s.peer_event(event)
                });
            }));
        }
        d.status = "Waiting for a direct route…".into();
        if let Some(h) = &d.hook {
            launch(op, &text, h.as_ref())
        }
    }
}
