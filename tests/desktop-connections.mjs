import test from 'node:test'
import assert from 'node:assert/strict'
import {connect} from 'node:net'
import {once} from 'node:events'

const base=process.env.MYGENT_TEST_URL
test('desktop serves simultaneous styles before any keep-alive connection closes',{skip:!base},async t=>{
  const {hostname,port}=new URL(base)
  assert.equal(hostname,'127.0.0.1')
  const sockets=Array.from({length:18},()=>connect(Number(port),hostname))
  t.after(()=>sockets.forEach(s=>s.destroy()))
  await Promise.all(sockets.map(s=>once(s,'connect',{signal:AbortSignal.timeout(10000)})))
  const responses=sockets.map(async(socket,i)=>{
    const file=i%2?'mobile.css':'dispatcher.css'
    const first=once(socket,'data',{signal:AbortSignal.timeout(10000)})
    socket.write('GET /'+file+' HTTP/1.1\r\nHost: '+hostname+':'+port+'\r\nConnection: keep-alive\r\n\r\n')
    const [data]=await first
    assert.match(data.toString(),/^HTTP\/1\.1 200 /)
  })
  await Promise.all(responses)
})
