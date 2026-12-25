import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {serve} from '../tools/control-host.mjs'
import {captureDelay,localBatch,visualPlan,describe,instructions} from '../apps/web/control-core.js'
import {visionPayload} from '../apps/web/vision.js'

test('Hover is offered only for desktop approval with a single preview-bound point',()=>{
  const frame={width:64,height:48},desktop={...frame,hover:true}
  const hover={type:'hover',x:63,y:47}
  const plan=JSON.stringify({summary:'Inspect menu',actions:[hover]})
  assert.doesNotMatch(instructions(frame),/hover/)
  assert.match(instructions(desktop),/without clicking/)
  assert.throws(()=>visualPlan(plan,frame))
  assert.deepEqual(visualPlan(plan,desktop).actions,[hover])
  assert.equal(describe(hover),'Hover (63, 47)')
  assert.deepEqual(localBatch('наведи 63 47',desktop),[hover])
  for(const bad of ['hover 64 0','hover 1 2 3','hover 0 0\nkey tab']){
    assert.throws(()=>localBatch(bad,desktop))
  }
})

test('Screen planning validates model suggestions and attaches pixels to the last user turn only',()=>{
  const frame={width:640,height:480}
  assert.deepEqual(localBatch('click 12 34\ntext Hello\nkey tab\nscroll 40 20 -2',frame),[
    {type:'click',x:12,y:34,count:1,button:'left'},{type:'text',text:'Hello'},
    {type:'key',key:'tab'},{type:'scroll',x:40,y:20,dy:-2}
  ])
  const plan=actions=>visualPlan(JSON.stringify({summary:'Plan',actions}),frame)
  assert.deepEqual(plan([]).actions,[])
  for(const action of [{type:'click',x:640,y:0},{type:'key',key:'ctrl+v'},{type:'shell'}]){
    assert.throws(()=>plan([action]))
  }
  assert.throws(()=>plan(Array(9).fill({type:'key',key:'tab'})))
  const image='data:image/jpeg;base64,/9j/2Q=='
  for(const provider of ['google','openai','anthropic']){
    const key=provider==='google'?'contents':'messages'
    const body={[key]:['user','assistant','user'].map(role=>({role,content:'example',parts:[{text:'example'}]}))}
    const request=visionPayload({provider,body,image})
    assert.ok(JSON.stringify(request[key].at(-1)).includes('/9j/2Q=='))
    assert.deepEqual(request[key].slice(0,2),body[key].slice(0,2))
    assert.ok(!JSON.stringify(body).includes('/9j/2Q=='))
    assert.throws(()=>visionPayload({provider,body,image:'https://example.invalid/foo.jpg'}))
  }
})

test('Wayland preview follows shared video frames and freezes before a local plan',
  {skip:!process.env.CHROMIUM_PATH},async t=>{
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    t.after(()=>browser.close())
    const app=await serve({port:0,portal:true,worker:()=>assert.fail('No XWayland input')})
    t.after(()=>app.close())
    const url='http://127.0.0.1:'+app.address().port
    const res=await fetch(url+'/control/start',{method:'POST',headers:{origin:url,'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},body:'{"consent":true}'})
    assert.equal(res.status,409)
    const page=await browser.newPage({serviceWorkers:'block'})
    page.setDefaultTimeout(6500)
    await page.goto(url)
    await page.waitForFunction(()=>!!document.querySelector('#openControl')?.onclick)
    await page.evaluate(()=>{
      const canvas=document.createElement('canvas')
      canvas.width=640;canvas.height=360
      window.draw=color=>{
        const c=canvas.getContext('2d')
        c.fillStyle=color;c.fillRect(0,0,640,360)
      }
      navigator.mediaDevices.getDisplayMedia=async options=>{
        if(options.monitorTypeSurfaces!=='exclude'||options.audio)throw Error('Unsafe picker options')
        const stream=canvas.captureStream(10)
        const track=window.shared=stream.getVideoTracks()[0]
        track.getSettings=()=>({displaySurface:'window'})
        draw('black')
        return stream
      }
    })
    await page.click('#attach')
    await page.click('#openControl')
    const dialog=page.locator('#controlDialog')
    const press=name=>dialog.getByRole('button',{name,exact:true}).click()
    await press('Share window')
    await press('Live preview')
    await page.evaluate(()=>draw('red'))
    await page.waitForFunction(()=>document.querySelector('#controlDialog canvas').getContext('2d').getImageData(0,0,1,1).data[0]>200)
    await dialog.getByLabel('Screen task').fill('click 100 80')
    await press('Plan actions')
    assert.ok(await dialog.getByRole('button',{name:'Live preview'}).isDisabled())
    assert.equal(await dialog.locator('li').count(),1)
    await press('Stop · Esc')
    assert.equal(await page.evaluate(()=>shared.readyState),'ended')
  })

test('Computer use previews screenshots and sends only a confirmed, rescaled batch to a synthetic window',
  {skip:!process.env.CHROMIUM_PATH},async t=>{
    const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
    t.after(()=>browser.close())
    const page=await browser.newPage({serviceWorkers:'block'})
    page.setDefaultTimeout(6000)
    const bytes=Buffer.from(await page.evaluate(()=>{
      const canvas=document.createElement('canvas')
      canvas.width=1600
      canvas.height=900
      const ctx=canvas.getContext('2d')
      ctx.fillStyle='#a9d7f4'
      ctx.fillRect(0,0,1600,900)
      ctx.fillStyle='#102030'
      ctx.fillRect(300,180,160,58)
      return canvas.toDataURL('image/jpeg').split(',')[1]
    }),'base64')
    const calls=[],errors=[],confirmations=[],external=[]
    let closed=0
    const app=await serve({port:0,portal:false,worker:()=>({
      async call(request){
        calls.push(request)
        if(request.op==='start')return {targets:[{id:'mock',title:'Synthetic window'}]}
        if(request.op==='frame')return {width:1600,height:900,bytes:request.reuse?Buffer.alloc(0):bytes,unchanged:request.reuse}
        if(request.op==='act')return {}
        throw Error('Unexpected operation')
      },
      close(){closed++}
    })})
    t.after(()=>app.close())
    const url='http://127.0.0.1:'+app.address().port
    await page.route('**/*',route=>{
      if(new URL(route.request().url()).origin===url)return route.continue()
      external.push(route.request().url())
      return route.abort()
    })
    page.on('pageerror',error=>errors.push(error.message))
    page.on('dialog',async d=>{
      confirmations.push(d.message())
      if(confirmations.length===1)await d.dismiss()
      else await d.accept()
    })
    await page.goto(url)
    await page.waitForFunction(()=>!!document.querySelector('#openControl')?.onclick)
    await page.click('#attach')
    await page.click('#openControl')
    const dialog=page.locator('#controlDialog')
    const button=name=>dialog.getByRole('button',{name,exact:true})
    await dialog.locator('input[type=file]').setInputFiles({name:'fixture.jpg',mimeType:'image/jpeg',buffer:bytes})
    await dialog.getByText(/Frame ready/).waitFor()
    await dialog.locator('canvas').click({position:{x:30,y:30}})
    assert.equal(await dialog.locator('li').count(),1)
    assert.equal(await button('Run · 1').count(),0)
    assert.deepEqual(calls,[])
    await button('Stop · Esc').click()
    await button('Choose window').click()
    await button('Refresh frame').click()
    await dialog.getByText(/Frame ready/).waitFor()
    assert.equal(await dialog.locator('canvas').getAttribute('width'),'1440')
    assert.equal(await dialog.getByLabel('Available windows').isDisabled(),true)
    await dialog.getByLabel('Screen task').fill('click 270 162\ntext Hello\nkey tab')
    await button('Plan actions').click()
    await button('Run · 3').click()
    assert.equal(calls.length,2)
    assert.match(confirmations[0],/Synthetic window.*\nClick \(270, 162\)\nType “Hello”\nKey · tab/)
    await button('Run · 3').click()
    await dialog.getByText(/Actions sent · 3/).waitFor()
    assert.deepEqual(calls.map(x=>x.op),['start','frame','act','frame'])
    assert.equal(calls[3].settle,true)
    assert.match(await dialog.locator('output').textContent(),/No visible change/)
    assert.equal(await dialog.locator('li').count(),0)
    assert.equal(await dialog.locator('canvas').getAttribute('width'),'1440')
    await button('Refresh frame').click()
    await dialog.getByText(/No visible change. Frame refreshed/).waitFor()
    assert.equal(calls.at(-1).settle,false)
    assert.deepEqual(calls[2].actions,[
      {type:'click',x:300,y:180,button:'left',count:1},
      {type:'text',text:'Hello'},{type:'key',key:'tab'}
    ])
    const preview=dialog.locator('canvas')
    await preview.click({position:{x:30,y:30},modifiers:['Shift']})
    await preview.click({position:{x:31,y:31}})
    assert.equal(await dialog.locator('li').count(),1)
    assert.match(await dialog.locator('output').textContent(),/Hover needs its own frame/)
    await button('Run · 1').click()
    await dialog.getByText(/Actions sent · 1/).waitFor()
    assert.match(confirmations.at(-1),/Hover \(/)
    assert.equal(calls.at(-2).actions[0].type,'hover')
    assert.equal(calls.at(-1).settle,true)
    await page.setViewportSize({width:360,height:740})
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    const stopped=page.waitForResponse(r=>r.url().endsWith('/control/stop'))
    await button('Stop · Esc').click()
    await stopped
    assert.equal(closed,1)
    assert.equal(await dialog.locator('canvas').getAttribute('width'),'1')
    assert.deepEqual(errors,[])
    assert.deepEqual(external,[])
  })

test('Extension captures account for review time without exceeding the capture rate',()=>{
  assert.equal(captureDelay(-Infinity,0),0)
  assert.equal(captureDelay(100,550,true),100)
  assert.equal(captureDelay(100,1000,true),16)
  assert.equal(captureDelay(100,1000),0)
  assert.equal(captureDelay(100,100),550)
})
