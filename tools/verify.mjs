import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {readdirSync} from 'node:fs'
const exe='./target/release/mygent'+(process.platform==='win32'?'.exe':'')
const desktop=spawn(exe,['serve','0'],{stdio:['ignore','pipe','inherit']})
try{
  const [buf]=await Promise.race([once(desktop.stdout,'data'),once(desktop,'exit').then(()=>{throw Error('Mygent did not start')})])
  const url=buf.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0]
  if(!url)throw Error('Missing local URL')
  const tests=readdirSync('tests').filter(s=>s.endsWith('.mjs')).map(s=>'tests/'+s)
  // Multiple cold browser contexts plus independent GGUF engines can saturate
  // memory on laptops and small CI runners. Keep browser workers bounded.
  const run=spawn(process.execPath,['--test','--test-concurrency=3',...tests],{stdio:'inherit',env:{...process.env,MYGENT_TEST_URL:url}})
  process.exitCode=(await once(run,'exit'))[0]??1
}finally{desktop.kill()}
