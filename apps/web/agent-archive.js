// A read-only archive source for the package scanner. Only the scanner's
// chosen files are expanded. No archive path is ever written to disk.
const utf8=new TextDecoder('utf-8',{fatal:true})
const check=(ok,text='Invalid or unsupported plugin ZIP.')=>{if(!ok)throw Error(text)}
function checksum(data){
  let n=-1
  for(const byte of data){
    n^=byte
    for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0)
  }
  return (n^-1)>>>0
}

async function extract(zip,start,length,method,size,crc){
  const input=zip.slice(start,start+length)
  let bytes
  if(method===0){
    check(length===size)
    bytes=new Uint8Array(await input.arrayBuffer())
  }else{
    check(method===8,'This entry needs ZIP Store or Deflate compression.')
    let decoder
    try{decoder=new DecompressionStream('deflate-raw')}
    catch{throw Error('Extract the ZIP locally and choose its folder on this platform.')}
    const reader=input.stream().pipeThrough(decoder).getReader()
    bytes=new Uint8Array(size)
    let offset=0
    while(true){
      const {done,value}=await reader.read()
      if(done)break
      if(offset+value.length>size){
        await reader.cancel()
        throw Error('An entry exceeds its declared ZIP size.')
      }
      bytes.set(value,offset)
      offset+=value.length
    }
    check(offset===size)
  }
  check(checksum(bytes)===crc,'ZIP checksum mismatch. Download the archive again.')
  return new Blob([bytes])
}

export async function archiveSource(file){
  check(file&&file.size>=22&&file.size<=64*1024*1024,'Choose a ZIP up to 64 MiB.')
  const bytes=new Uint8Array(await file.arrayBuffer())
  const view=new DataView(bytes.buffer)
  const u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true)
  let end=bytes.length-22
  const min=Math.max(0,end-65535)
  while(end>=min&&(u32(end)!==0x06054b50||end+22+u16(end+20)!==bytes.length))end--
  check(end>=min&&!u32(end+4)&&u16(end+8)===u16(end+10))
  const count=u16(end+10),central=u32(end+16)
  check(count>0&&count<=20000&&central+u32(end+12)===end)
  const entries=[],seen=new Set()
  let i=central
  for(let n=0;n<count;n++){
    check(i+46<=end&&u32(i)===0x02014b50&&!u16(i+34))
    const flags=u16(i+8),method=u16(i+10),crc=u32(i+16)
    const length=u32(i+20),size=u32(i+24),names=u16(i+28),local=u32(i+42)
    const attrs=u32(i+38)>>>28
    const next=i+46+names+u16(i+30)+u16(i+32)
    check(next<=end&&names>0&&names<=2000&&local+30<=central&&!(flags&0x2041))
    check(u32(local)===0x04034b50&&u16(local+6)===flags&&u16(local+8)===method&&u16(local+26)===names)
    const start=local+30+names+u16(local+28)
    check(start+length<=central)
    const path=utf8.decode(bytes.subarray(i+46,i+46+names))
    check(path===utf8.decode(bytes.subarray(local+30,local+30+names)))
    check(!/[\x00-\x1f\\:]|(^|\/)\.{1,2}(\/|$)|^\/|\/\//.test(path),'Unsafe path in plugin ZIP.')
    check(!seen.has(path),'Duplicate path in plugin ZIP.')
    seen.add(path)
    i=next
    if(path.endsWith('/')||path.startsWith('__MACOSX/')||(attrs!==0&&attrs!==8))continue
    entries.push({path,size,read:()=>{
      check(size<=262144,'Oversized ZIP entry.')
      return extract(file,start,length,method,size,crc)
    }})
  }
  check(i===end&&entries.length)
  const prefix=entries[0].path.split('/')[0]+'/'
  // Keep meaningful one-folder packages such as commands/review.md.
  if(!/^(\.|skills?\/|commands?\/|agents?\/|rules\/|workflows\/|prompts\/)/i.test(prefix)&&entries.every(e=>e.path.startsWith(prefix)))
    for(const e of entries)e.path=e.path.slice(prefix.length)
  return {name:file.name.replace(/\.[^.]+$/,''),source:'Archive · '+file.name,entries}
}
