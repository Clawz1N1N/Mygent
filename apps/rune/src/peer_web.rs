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
       else if(current.peer?.ready)emit('ready')
       else if(current.code&&current.peer?.dc?.readyState==='open')emit('compare',current.code)
     },
     compare:code=>{current.code=code},
     receiveLive:packet=>{
       if(current.peer?.ready&&packet?.v===1&&packet.type==='hello'&&typeof packet.name==='string'&&packet.name.length<=40)
         emit('name',packet.name)
     },
     receive:archive=>emit('in',JSON.stringify(archive)),
     receiveFile:()=>emit('notice','Use the web workspace to receive files.')
   })
   emit('offer',op==='offer'?await peer.offer():await peer.answer(text))
 }catch{emit('closed')}
}
export async function transmit(text,name){
 const current=session
 try{
   if(name){await current.peer.sendLive({v:1,type:'hello',name,tools:[],prompts:false});return}
   if(!text){await current.peer.confirm();return}
   await current.peer.send(JSON.parse(text))
   if(session===current)current.callback('sent','')
 }catch{if(session===current)current.callback('closed','')}
}
"#)]
extern "C" {
    pub(super) fn disconnect();
    fn launch(op: &str, text: &str, callback: &JsValue);
    fn transmit(text: &str, name: &str);
}
pub(super) fn send(command: Command) {
    match command {
        Command::Confirm => transmit("", ""),
        Command::Name(name) => transmit("", &name),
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
                        "in" => Event::Received(value.into_bytes()),
                        "sent" => Event::Sent,
                        "notice" => {
                            s.devices.status = value;
                            return;
                        }
                        _ => Event::Closed,
                    };
                    s.devices.event(event)
                });
            }));
        }
        d.status = "Waiting for a direct route…".into();
        if let Some(h) = &d.hook {
            launch(op, &text, h.as_ref())
        }
    }
}
