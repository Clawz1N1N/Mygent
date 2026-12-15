import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {starters} from "../apps/web/catalog-data.js";
import {filterModels, getFiles, searchHub, hubPage} from "../apps/web/catalog.js";
import {fileURL, limitation, maxBytes, verifiedBlob} from "../apps/web/engine.js";

const [lfm]=starters,file=lfm.files[0];

test("Hub paginates public GGUF, sends precise limits and rebuilds trusted URLs",async t=>{
  const calls=[];
  const links=[
    '<https://huggingface.co/api/models?cursor=a%2Bb%3D&bad=1>; rel="next"',
    '',
    '<https://invalid.example/api/models?cursor=bad>; rel="next"'
  ];
  t.mock.method(globalThis,"fetch",async url=>{
    calls.push(url);
    return Response.json([{id:lfm.id,sha:lfm.sha,gguf:{total:lfm.params}},{id:"private",private:true}],
      {headers:{Link:links.shift()}});
  });
  const page=await hubPage();
  assert.equal(page.scanned,2);
  assert.equal(page.rows.length,1);
  assert.equal(page.cursor,"a+b=");
  const initial=calls[0].searchParams;
  assert.equal(initial.get("filter"),"gguf");
  assert.equal(initial.has("pipeline_tag"),false);
  assert.equal(initial.get("num_parameters"),"min:1,max:9000000000");
  assert.equal(initial.get("gated"),"false");
  await hubPage({sort:"params",max:1.234,cursor:page.cursor});
  const next=calls[1].searchParams;
  assert.equal(next.get("cursor"),page.cursor);
  assert.equal(next.has("bad"),false);
  assert.equal(next.get("num_parameters"),"min:1,max:1234000000");
  assert.equal(next.get("sort"),"num_parameters");
  assert.equal(next.get("direction"),"1");
  await assert.rejects(hubPage({max:0}),/pagination link/);
  assert.equal(calls[2].searchParams.has("num_parameters"),false);
  assert.ok(calls.every(url=>url.origin==="https://huggingface.co"));
});

test("9B is inclusive; unknown counts require explicitly selecting all",()=>{
  const rows=[{id:"a",params:9e9},{id:"b",params:9e9+1},{id:"c",params:0},{id:"d",params:400e6}];
  assert.deepEqual(filterModels(rows,{sort:"params"}).map(m=>m.id),["d","a"]);
  assert.equal(filterModels(rows,{max:0}).length,4);
  const wrong=[{id:"a/Qwen3.8-27B-GGUF",params:460730000,architecture:"clip"},
    {id:"a/Example-27B-Q4",params:460730000,architecture:"unknown"}];
  assert.deepEqual(filterModels(wrong),[]);
  assert.equal(filterModels(wrong,{max:0}).length,2);
  assert.equal(filterModels(starters).length,9);
  assert.deepEqual(filterModels(starters,{search:"LFM3"}),[lfm]);
  assert.equal(filterModels(starters,{architecture:"lfm3"})[0].id,lfm.id);
  assert.equal(filterModels(starters,{sort:"params"})[0].params,134515008);
  assert.equal(filterModels(rows,{max:0.5}).length,1);
});

test("pinned starter revisions, SHA-256 and one-file GGUF only",()=>{
  for(const repo of starters) {
    for(const item of repo.files) assert.match(fileURL(repo,item),/^https:\/\/huggingface\.co\/.+\/resolve\/[a-f0-9]{40}\/.+\.gguf$/);
    assert.equal(limitation(repo,repo.files[0]),"");
  }
  for(const path of ["../../x.gguf","%2F.gguf","mmproj.gguf","x-00001-of-00003.gguf","x.gguf?token=t","x.js"])
    assert.throws(()=>fileURL(lfm,{...file,path}));
  for(const patch of [{sha:"main"},{id:"../x"},{id:"host/x/z"},{id:"link?param/a"}])
    assert.throws(()=>fileURL({...lfm,...patch},file));
  assert.throws(()=>fileURL(lfm,{...file,sha256:""}));
  assert.ok(limitation(lfm,{bytes:maxBytes+1}));
  assert.ok(limitation({...lfm,architecture:"unsupported"},file));
});

test("verification rejects wrong byte count, signature, digest and cancellation",async()=>{
  const body="GGUF"+"0".repeat(32);
  const meta=data=>({bytes:data.length,sha256:createHash("sha256").update(data).digest("hex")});
  const verify=(data,info=meta(data),signal)=>verifiedBlob(new Blob([data]).stream(),info,signal);
  assert.equal(await (await verify(body)).text(),body);
  await assert.rejects(verify(body,{...meta(body),bytes:12}));
  await assert.rejects(verify(body,{...meta(body),bytes:100}),/SHA-256/);
  await assert.rejects(verify(body,meta(body.toLowerCase())),/SHA-256/);
  await assert.rejects(verify(body.toLowerCase()),/GGUF/);
  await assert.rejects(verify(body,meta(body),AbortSignal.abort()),{name:"AbortError"});
});

test("Hub requests omit credentials and filter inaccessible or unverified files",async t=>{
  const {id,sha}=lfm;
  const row={id,sha,gguf:{total:lfm.params,architecture:lfm.architecture}};
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    const u=new URL(url);
    assert.equal(u.origin,"https://huggingface.co");
    assert.equal(options.credentials,"omit");
    assert.equal(options.referrerPolicy,"no-referrer");
    assert.equal(options.redirect,"error");
    if(u.pathname==="/api/models") {
      assert.equal(u.searchParams.get("search"),"a&token=t");
      assert.equal(u.searchParams.has("token"),false);
      return Response.json([row,{...row,gated:"auto"},{...row,private:true}]);
    }
    assert.equal(u.pathname,"/api/models/"+id+"/revision/"+sha);
    return Response.json({id,sha,siblings:[
      {rfilename:file.path,size:file.bytes,lfs:{sha256:file.sha256}},
      {rfilename:"readme.md"},{rfilename:"unsafe.gguf",size:file.bytes}
    ]});
  });
  const results=await searchHub("a&token=t");
  assert.equal(results.length,1);
  assert.deepEqual(await getFiles(results[0]),[file]);
});
