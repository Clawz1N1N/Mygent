import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {serve,desktopWorker,needsPortal} from '../tools/control-host.mjs'

async function fixture(t,{override}={}){
  let clock=1000,closed=0
  const calls=[]
  const app=await serve({port:0,portal:false,now:()=>clock,worker:()=>({
    async call(request){
      calls.push(request)
      if(override)return override(request)
      if(request.op==='start')return {targets:[{id:'a',title:'Canvas'},{id:'b',title:'Other'}]}
      if(request.op==='frame')return {width:80,height:42,bytes:Buffer.from([255,216,255,217])}
    },
    close(){closed++}
  })})
  t.after(()=>app.close())
  assert.equal(app.address().address,'127.0.0.1')
  const url='http://127.0.0.1:'+app.address().port
  const post=(name,data,headers={})=>fetch(url+'/control/'+name,{method:'POST',headers:{
    origin:url,'Content-Type':'application/json','X-Mygent-Client':'desktop-v1',...headers
  },body:JSON.stringify(data)})
  const start=async()=>{const res=await post('start',{consent:true});assert.equal(res.status,200);return res.json()}
  return {post,start,url,calls,tick:ms=>clock+=ms,closed:()=>closed}
}

test('Wayland uses the browser chooser even when DISPLAY exposes XWayland',()=>{
  assert.ok(needsPortal('linux',{DISPLAY:':0',XDG_SESSION_TYPE:'wayland'}))
  assert.ok(needsPortal('linux',{DISPLAY:':0',WAYLAND_DISPLAY:'wayland-0'}))
  assert.equal(needsPortal('linux',{XDG_SESSION_TYPE:'x11'}),false)
  assert.equal(needsPortal('win32',{WAYLAND_DISPLAY:'wayland-0'}),false)
})

test('Control host requires local origin and explicit consent before starting a worker',async t=>{
  const {url,post,calls}=await fixture(t)
  const index=await fetch(url)
  assert.match(await index.text(),/<html data-control-host /)
  assert.equal(index.headers.get('x-frame-options'),'DENY')
  assert.equal((await fetch(url+'/tools/control-worker.py')).status,404)
  assert.equal((await post('status',{})).status,200)
  for(const headers of [{origin:'https://foreign.invalid'},{origin:'null'},{'X-Mygent-Client':''},{'Content-Type':'text/plain'}]){
    assert.equal((await post('start',{consent:true},headers)).status,403)
  }
  assert.equal((await post('start',{})).status,403)
  assert.equal((await post('start',{consent:true,command:'cmd'})).status,400)
  assert.equal((await post('start',{payload:'0'.repeat(33000)})).status,413)
  assert.equal((await post('exec',{})).status,404)
  assert.deepEqual(calls,[])
})

test('Control host binds one target and consumes a fresh JPEG exactly once per validated batch',async t=>{
  const {start,post,tick,calls,closed}=await fixture(t)
  const {session,expiresAt}=await start()
  assert.equal(expiresAt,301000)
  assert.equal((await post('start',{consent:true})).status,409)
  assert.equal((await post('frame',{session:'bad',target:'a'})).status,403)
  assert.equal((await post('frame',{session,target:'unknown'})).status,403)
  const next=async()=>{
    const r=await post('frame',{session,target:'a'})
    assert.equal(r.status,200)
    assert.equal(r.headers.get('content-type'),'image/jpeg')
    assert.equal(r.headers.get('cache-control'),'no-store')
    assert.equal(r.headers.get('x-frame-width'),'80')
    assert.equal(r.headers.get('x-frame-height'),'42')
    assert.deepEqual([...new Uint8Array(await r.arrayBuffer())],[255,216,255,217])
    return r.headers.get('x-frame-id')
  }
  const frame=await next()
  assert.equal((await post('frame',{session,target:'b'})).status,403)
  const act=(frame,actions)=>post('act',{session,frame,actions})
  const click={type:'click',x:79,y:41}
  for(const invalid of [[],Array(9).fill(click),[{...click,x:80}],[{...click,y:42}],[{...click,y:.5}],
    [{...click,command:'bad'}],[{type:'key',key:'alt+tab'}],[{type:'text',text:'a\nb'}],
    [{type:'text',text:'a'.repeat(513)}],[{type:'scroll',x:0,y:0,dy:-11}],[click,{type:'exec'}]]){
    assert.equal((await act(frame,invalid)).status,400)
  }
  assert.equal(calls.length,2)
  const actions=[click,{type:'key',key:'ctrl+a'},{type:'text',text:'Вітаю 👋'},{type:'scroll',x:0,y:0,dy:2}]
  assert.deepEqual(await (await act(frame,actions)).json(),{ok:true,count:4})
  assert.equal((await act(frame,actions)).status,409)
  const previous=await next(),fresh=await next()
  assert.equal((await act(previous,actions)).status,409)
  tick(30000)
  assert.equal((await act(fresh,actions)).status,409)
  tick(270000)
  assert.equal((await post('frame',{session,target:'a'})).status,403)
  assert.equal(closed(),1)
  assert.equal(calls.filter(c=>c.op==='act').length,1)
})

test('Only a matching preview can be reused, and a static frame renews its one-use ticket',async t=>{
  const {start,post,calls}=await fixture(t,{override:request=>{
    if(request.op==='start')return {targets:[{id:'a'}]}
    if(request.op==='frame')return {width:8,height:6,bytes:request.reuse?Buffer.alloc(0):Buffer.from([1]),unchanged:request.reuse}
  }})
  const {session}=await start()
  const frame=previous=>post('frame',{session,target:'a',previous})
  const act=frame=>post('act',{session,frame,actions:[{type:'key',key:'tab'}]})
  const first=await frame('bogus')
  assert.equal(first.status,200)
  const id=first.headers.get('x-frame-id')
  assert.equal((await act(id)).status,200)
  const next=await frame(id)
  assert.equal(next.status,204)
  assert.equal(calls.at(-1).settle,true)
  const renewed=next.headers.get('x-frame-id')
  assert.ok(renewed&&renewed!==id)
  assert.equal((await act(id)).status,409)
  assert.equal((await act(renewed)).status,200)
  assert.equal((await frame(id)).status,200)
  assert.equal(calls.at(-1).reuse,undefined)
})

test('A desktop hover cannot carry a click or skip the next preview',async t=>{
  const {start,post,calls}=await fixture(t)
  const {session}=await start()
  const frame=(await post('frame',{session,target:'a'})).headers.get('x-frame-id')
  const act=actions=>post('act',{session,frame,actions})
  const hover={type:'hover',x:79,y:41},click={...hover,type:'click'}
  for(const actions of [[hover,click],[click,hover],[{...hover,count:1}],[{...hover,x:80}]]){
    assert.equal((await act(actions)).status,400)
  }
  assert.equal((await act([hover])).status,200)
  assert.deepEqual(calls.at(-1).actions,[hover])
  assert.equal((await act([click])).status,409)
})

test('Stop interrupts a busy control session and late replies cannot reopen it',async t=>{
  const waiting=Promise.withResolvers(),started=Promise.withResolvers()
  const {start,post,closed}=await fixture(t,{override:request=>{
    if(request.op==='start')return {targets:[{id:'a'}]}
    started.resolve()
    return waiting.promise
  }})
  const {session}=await start()
  const pending=post('frame',{session,target:'a'})
  await started.promise
  assert.equal((await post('frame',{session,target:'a'})).status,409)
  assert.equal((await post('stop',{session:'other'})).status,403)
  assert.equal((await post('stop',{session})).status,200)
  assert.equal(closed(),1)
  waiting.resolve({width:100,height:80,bytes:Buffer.alloc(0)})
  assert.equal((await pending).status,409)
})

// A private synthetic framebuffer and input recorder. Never enumerate, capture or control a desktop.
test('Windows, macOS and X11 hover emit only motion and refuse to drag a held button',
  {skip:!process.env.MYGENT_TEST_CONTROL_PYTHON},async t=>{
    const code=String.raw`
import sys, importlib.util
from types import SimpleNamespace as Obj
spec = importlib.util.spec_from_file_location("ctrl", sys.argv[1])
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
target, point = (1, 23), (31, 42)
moves = []
for held in [False, True]:
    win = m.Windows.__new__(m.Windows)
    win.api = Obj(GetAsyncKeyState=lambda k: 0x8000 if held and k == 1 else 0,
                  SetCursorPos=moves.append, GetCursorPos=lambda: point)
    win.gui = Obj(WindowFromPoint=lambda pt: 4, GetAncestor=lambda child, mode: target[0])
    mac = m.Mac.__new__(m.Mac)
    mac.q = Obj(kCGEventSourceStateCombinedSessionState=0, kCGEventMouseMoved=5,
                CGEventSourceButtonState=lambda source, index: held and index == 0,
                CGEventCreateMouseEvent=lambda _,kind,pt,button: pt if kind == 5 else None)
    mac.ax = Obj(AXUIElementCopyElementAtPosition=lambda *args: (0, 1),
                 AXUIElementCreateSystemWide=lambda: 1, AXUIElementGetPid=lambda *args: (0,target[1]))
    mac.post = moves.append
    x = m.X11.__new__(m.X11)
    x.X = Obj(Button1Mask=256, Button2Mask=512, Button3Mask=1024, Button4Mask=2048,
              Button5Mask=4096, MotionNotify=6)
    x.d = None
    x.root = Obj(query_pointer=lambda: Obj(mask=256 if held else 0, child=target[0]))
    x.xtest = Obj(fake_input=lambda _,kind,x,y:moves.append((x,y) if kind == 6 else None))
    for adapter in [win,mac,x]:
        adapter.foreground = lambda t: t == target
        moves.clear()
        try:
            adapter.pointer(target,point,{"type":"hover"})
            assert not held and moves == [point]
        except m.Refused:
            assert held and moves == []
sys.stdin.buffer.readline()
m.reply({"checked":6})
sys.stdin.buffer.readline()
`
    const worker=desktopWorker((bin,args,opts)=>spawn(bin,[...args.slice(0,-1),'-c',code,args.at(-1)],opts))
    t.after(()=>worker.close())
    assert.equal((await worker.call({op:'test'})).checked,6)
  })

test('Python worker streams synthetic JPEG frames, maps coordinates and rejects focus loss',
  {skip:!process.env.MYGENT_TEST_CONTROL_PYTHON},async t=>{
    const code=String.raw`
import sys, json, importlib.util
from PIL import Image
spec = importlib.util.spec_from_file_location("ctrl", sys.argv[1])
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
m.Image = Image
m.consent = lambda: None
for dims in [(1,1),(97,53),(1937,1241)]:
    grid = m.Session.grid(Image.effect_noise(dims, 45).convert("RGB"))
    cells = m.Session.fingerprints(grid)
    assert len(cells) == grid[0] * grid[1]
    assert all(m.Session.tile(grid, i) == cell for i, cell in enumerate(cells))
# Time only the scheduled delays. JPEG encoding on a busy test host can
# otherwise consume the entire observation deadline before the second frame.
class Clock:
    now = 0
    def monotonic(self): return self.now
    def sleep(self, seconds): self.now += seconds
m.time = Clock()
class Fake:
    active = True
    base = Image.effect_noise((3200,1800), 60).convert("RGB")
    captures = 0
    presses = 0
    def windows(self): return [(12, "Синтетичний тест")]
    def foreground(self, t): return t == 12 and self.active
    def bounds(self, t): return (-100, 20, 3200, 1800)
    def capture(self, t, w, h):
        self.captures += 1
        if self.captures == 4: self.base.paste("black",(0,0,100,100))
        if getattr(self, "popup", None) and m.time.now >= self.popup:
            self.base.paste("green",(2100,900,3200,1800))
            self.popup = None
        return self.base.copy()
    def pointer(self, t, pt, action):
        assert pt == (3099, 1819)
        assert not getattr(self, "stale", False), "stale input injected"
        if action["type"] == "hover":
            self.popup = m.time.now + .5
            return
        self.presses += 1
        if getattr(self, "navigate", False):
            assert action.get("button") == "right"
            self.base.paste("blue",(3185,1785,3200,1800))
            self.navigate = False
    def text(self, text): assert text == "Перевірка"
    def key(self, key): self.active = False
s = m.Session(Fake())
for line in sys.stdin.buffer:
    req = json.loads(line)
    try:
        if req["op"] == "start": m.reply(*s.start())
        if req["op"] == "frame":
            s.desktop.stale = False
            header, image = s.frame(req["target"], req.get("reuse"), req.get("settle"))
            m.reply(dict(header, captures=s.desktop.captures),image)
        if req["op"] == "replace":
            s.desktop.base.paste("white",(0,0,3200,1800))
            s.desktop.stale = True
            m.reply({})
        if req["op"] == "small-change":
            s.desktop.base.paste("red",(3185,1785,3200,1800))
            assert s.scene(s.desktop.base) == s.scene_id, "whole window guard would catch this"
            m.reply({})
        if req["op"] == "outside":
            s.desktop.base.paste("orange",(0,0,15,15))
            m.reply({})
        if req["op"] == "navigate":
            s.desktop.navigate = True
            m.reply({})
        if req["op"] == "metrics":
            m.reply({"presses":s.desktop.presses,"captures":s.desktop.captures})
        if req["op"] == "act": m.reply(*s.act(req["actions"]))
        if req["op"] == "act_frame":
            start = m.time.now
            header, image = s.act_frame(req["target"], req["actions"])
            m.reply(dict(header,waitMs=round((m.time.now-start)*1000)),image)
    except m.Refused as error:
        m.reply({"error": str(error)})
`
    const worker=desktopWorker((bin,args,opts)=>spawn(bin,[...args.slice(0,-1),'-c',code,args.at(-1)],opts))
    t.after(()=>worker.close())
    const {targets}=await worker.call({op:'start'})
    assert.equal(targets[0].title,'Синтетичний тест')
    const {bytes,width,height}=await worker.call({op:'frame',target:targets[0].id})
    assert.deepEqual([width,height],[1600,900])
    assert.equal(bytes.readUInt16BE(),0xffd8)
    assert.ok(bytes.length>65536)
    const next={op:'frame',target:targets[0].id,reuse:true}
    const still=await worker.call(next)
    assert.equal(still.unchanged,true)
    assert.equal(still.bytes.length,0)
    const changed=await worker.call({...next,settle:true})
    assert.equal(changed.captures,4)
    assert.ok(changed.bytes.length>0)
    assert.ok(!bytes.equals(changed.bytes))
    const fast={op:'act_frame',target:targets[0].id,actions:[{type:'click',x:1599,y:899}]}
    await assert.rejects(worker.call({...fast,target:'wrong'}))
    await worker.call({op:'small-change'})
    await assert.rejects(worker.call(fast),/contents changed/)
    assert.equal((await worker.call({op:'metrics'})).presses,0)
    await worker.call(next)
    await worker.call({op:'outside'})
    const before=await worker.call({op:'metrics'})
    await worker.call({...fast,actions:[{...fast.actions[0],count:2}]})
    const after=await worker.call({op:'metrics'})
    assert.equal(after.captures-before.captures,2,'one preflight, one changed preview')
    assert.equal(after.presses,1)
    await worker.call({op:'navigate'})
    await assert.rejects(worker.call({...fast,actions:[{...fast.actions[0],button:'right'},fast.actions[0]]}),/partial results/)
    assert.equal((await worker.call({op:'metrics'})).presses,2)
    await assert.rejects(worker.call(fast),/Refresh/)
    await worker.call(next)
    const result=await worker.call({...fast,actions:Array(8).fill(fast.actions[0])})
    assert.equal(result.unchanged,true)
    assert.equal(result.waitMs,7*16+16+32+64)
    const hover={type:'hover',x:1599,y:899}
    await assert.rejects(worker.call({...fast,actions:[hover,fast.actions[0]]}),/result of hovering/)
    const last=await worker.call({op:'metrics'})
    const menu=await worker.call({...fast,actions:[hover]})
    assert.ok(menu.bytes.length>0)
    assert.equal(menu.waitMs,550)
    const opened=await worker.call({op:'metrics'})
    assert.equal(opened.presses,last.presses)
    assert.equal(opened.captures-last.captures,2)
    await worker.call({op:'replace'})
    await assert.rejects(worker.call(fast),/contents changed/)
    await worker.call(next)
    await assert.rejects(worker.call({op:'act',actions:[
      {type:'click',x:1599,y:899},{type:'text',text:'Перевірка'},
      {type:'key',key:'tab'},{type:'text',text:'never'}
    ]}),/Focus/)
  })
