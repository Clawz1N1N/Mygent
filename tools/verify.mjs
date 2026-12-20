import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {readFileSync,readdirSync} from 'node:fs'
const exe='./target/release/mygent'+(process.platform==='win32'?'.exe':'')
const desktop=spawn(exe,['serve','0'],{stdio:['ignore','pipe','inherit']})
try{
  const [buf]=await Promise.race([once(desktop.stdout,'data'),once(desktop,'exit').then(()=>{throw Error('Mygent did not start')})])
  const url=buf.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0]
  if(!url)throw Error('Missing local URL')
  // The desktop host embeds the web bundle at compile time. Reject stale
  // executables before spending several minutes testing a different UI.
  const shell=await fetch(new URL('sw.js',url),{redirect:'error',signal:AbortSignal.timeout(10000)})
  if(!shell.ok||!readFileSync('apps/web/sw.js').equals(Buffer.from(await shell.arrayBuffer())))
    throw Error('Desktop bundle differs from apps/web. Rebuild with cargo build --locked --release -p mygent before testing.')
  const tests=readdirSync('tests').filter(s=>s.endsWith('.mjs')).map(s=>'tests/'+s)
  // Multiple cold browser contexts plus independent GGUF engines can saturate
  // memory on laptops and small CI runners. Keep browser workers bounded.
  const run=spawn(process.execPath,['--test','--test-concurrency=3',...tests],{stdio:'inherit',env:{...process.env,MYGENT_TEST_URL:url}})
  process.exitCode=(await once(run,'exit'))[0]??1
}finally{desktop.kill()}
