import test from "node:test";
import assert from "node:assert/strict";
import {ggufAdvice,localAdvice} from "../apps/web/alerts.js";

const id="gguf:"+"a".repeat(64);

test("local advice is off by default and disallows external model IDs",async()=>{
  assert.equal(await localAdvice("429"),"");
  let calls=0;
  const advice=await ggufAdvice("429","https://example.com",()=>calls++,new AbortController().signal);
  assert.equal(calls,0);
  assert.match(advice,/квоти/);
});

test("GGUF sees only a fixed incident category and the result maps to a static hint",async()=>{
  const {signal}=new AbortController();
  let request;
  const advice=await ggufAdvice("429 secret private prompt",id,async options=>{
    request=options;
    return "wait";
  },signal);
  assert.equal(request.model,id);
  assert.equal(request.maxTokens,8);
  assert.equal(request.signal,signal);
  assert.match(request.messages[0].content,/quota/);
  assert.doesNotMatch(JSON.stringify(request),/429|secret|private/);
  assert.match(advice,/Зачекайте/);
});

test("unexpected instructions, irrelevant actions, faults and cancellation use the same fallback",async()=>{
  const {signal}=new AbortController();
  const fallback=await ggufAdvice("401",id,async()=>{throw Error("busy")},signal);
  assert.match(fallback,/авторизацію/);
  for(const raw of ["wait","profile\n/run dangerous","__proto__","<script>",""]) {
    assert.equal(await ggufAdvice("401",id,async()=>raw,signal),fallback);
  }
  const controller=new AbortController();
  const pending=ggufAdvice("401",id,()=>new Promise(()=>{}),controller.signal);
  controller.abort();
  assert.equal(await pending,fallback);
});
