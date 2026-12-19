// Make the portable Windows executable self-contained. The Rust launcher
// independently verifies the archive digest before extracting any files.
import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {open,readFile,rename,rm} from 'node:fs/promises'
import {resolve} from 'node:path'
import {randomUUID} from 'node:crypto'

const [launcher,zip,output]=process.argv.slice(2)
if(!output||new Set([launcher,zip,output].map(x=>resolve(x).toLowerCase())).size!==3)
  throw Error('Expected three distinct paths for the launcher, runtime ZIP and portable EXE')
const expected='79952d052efe63056a11e868b1261585222a2bad42591d92ee90e7c0e10d1178'
const footer=Buffer.alloc(24)
footer.write('MYGENT-RUNTIME01',8)
const stage=output+'.'+randomUUID()+'.tmp'
const exe=await readFile(launcher)
if(exe.toString('ascii',0,2)!=='MZ'||exe.readUInt16LE(exe.readUInt32LE(0x3c)+24+68)!==2||
   exe.subarray(-16).equals(footer.subarray(8)))throw Error('Expected an unpackaged Windows GUI executable')
try{
  const file=await open(stage,'wx')
  try{
    await file.writeFile(exe)
    let size=0
    const hash=createHash('sha256')
    for await(const data of createReadStream(zip)){
      size+=data.length
      if(size>350000000)throw Error('Runtime exceeds the expected size')
      hash.update(data)
      await file.writeFile(data)
    }
    if(hash.digest('hex')!==expected)throw Error('Runtime digest mismatch')
    footer.writeBigUInt64LE(BigInt(size))
    await file.writeFile(footer)
    await file.sync()
  }finally{await file.close()}
  await rename(stage,output)
}finally{await rm(stage,{force:true})}
