export function uid() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n=>n.toString(16).padStart(2,"0")).join("");
}
export function storage() {
  return new Promise((resolve,reject)=>{
    const req = indexedDB.open("mygent.chat",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("entries");
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>resolve(req.result);
  });
}

export function transact(db, op, mode="readwrite") {
  return new Promise((resolve,reject)=>{
    if (!db) return reject(new Error("Сховище недоступне"));
    const tx = db.transaction("entries",mode);
    const req = op(tx.objectStore("entries"));
    tx.oncomplete=()=>resolve(req?.result);
    tx.onabort=()=>reject(tx.error);
  });
}

function check(ok) {
  if (!ok) throw new Error("Пошкоджений або надто великий архів чатів");
}
// The archive can display counters, but never attribute them to local accounts.
function publicMessage(m) {
  check(["assistant","user"].includes(m?.role) && typeof m.content==="string" && m.content.length<=2000000);
  const copy={role:m.role,content:m.content};
  const valid=n=>Number.isSafeInteger(n)&&n>=0&&n<8640000000000000;
  if(valid(m.time))copy.time=m.time;
  if(valid(m.files))copy.files=m.files;
  if(valid(m.elapsed))copy.elapsed=m.elapsed;
  if(m.command===true)copy.command=true;
  if(m.interrupted===true)copy.interrupted=true;
  const calls=m.usage??m.archivedUsage;
  if(m.role==="assistant"&&Array.isArray(calls)&&calls.length<=64) {
    copy.archivedUsage=calls.filter(r=>valid(r?.input)&&valid(r?.output)).map(r=>{
      const record={input:r.input,output:r.output,complete:r.complete===true,
        estimated:["input","output"].filter(k=>Array.isArray(r.estimated)&&r.estimated.includes(k))};
      for(const field of ["elapsed","cached","written","reasoning"])if(valid(r[field]))record[field]=r[field];
      return record;
    });
  }
  return copy;
}

// Only copy displayable values. No provider metadata, tool actions, IDs or settings.
function clean(chat) {
  check(typeof chat?.title==="string" && chat.title.length<=128 && Number.isSafeInteger(chat.updated));
  check(Array.isArray(chat.messages) && chat.messages.length<=20000);
  return {
    title:chat.title, updated:chat.updated,
    messages:chat.messages.map(publicMessage)
  };
}
export function snapshot(chats) {
  check(Array.isArray(chats)&&chats.length<=5000);
  return {version:1, chats:chats.map(clean)};
}
export function restore(data) {
  check(data?.version===1);
  const chats = snapshot(data.chats).chats.map(chat=>({...chat,id:uid(),restored:true}));
  check(JSON.stringify(chats).length<=32*1024*1024);
  return chats;
}
