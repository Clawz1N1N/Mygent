/*! wllama Copyright (c) 2024 Xuan Son NGUYEN
llama.cpp Copyright (c) 2023-2026 The ggml authors
The MIT License (MIT)

Copyright (c) 2022 Paul Miller (https://paulmillr.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the “Software”), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.*/
var Ft=Object.defineProperty,Lt=Object.defineProperties,Ot=Object.getOwnPropertyDescriptors,ae=Object.getOwnPropertySymbols,rt=Object.prototype.hasOwnProperty,st=Object.prototype.propertyIsEnumerable,ke=(t,e)=>(e=Symbol[t])?e:Symbol.for("Symbol."+t),Dt=Math.pow,xe=(t,e,r)=>e in t?Ft(t,e,{enumerable:!0,configurable:!0,writable:!0,value:r}):t[e]=r,M=(t,e)=>{for(var r in e||(e={}))rt.call(e,r)&&xe(t,r,e[r]);if(ae)for(var r of ae(e))st.call(e,r)&&xe(t,r,e[r]);return t},D=(t,e)=>Lt(t,Ot(e)),Oe=(t,e)=>{var r={};for(var n in t)rt.call(t,n)&&e.indexOf(n)<0&&(r[n]=t[n]);if(t!=null&&ae)for(var n of ae(t))e.indexOf(n)<0&&st.call(t,n)&&(r[n]=t[n]);return r},p=(t,e,r)=>xe(t,typeof e!="symbol"?e+"":e,r),d=(t,e,r)=>new Promise((n,s)=>{var a=l=>{try{i(r.next(l))}catch(c){s(c)}},o=l=>{try{i(r.throw(l))}catch(c){s(c)}},i=l=>l.done?n(l.value):Promise.resolve(l.value).then(a,o);i((r=r.apply(t,e)).next())}),V=function(t,e){this[0]=t,this[1]=e},Ne=(t,e,r)=>{var n=(o,i,l,c)=>{try{var u=r[o](i),h=(i=u.value)instanceof V,y=u.done;Promise.resolve(h?i[0]:i).then(m=>h?n(o==="return"?o:"next",i[1]?{done:m.done,value:m.value}:m,l,c):l({value:m,done:y})).catch(m=>n("throw",m,l,c))}catch(m){c(m)}},s=o=>a[o]=i=>new Promise((l,c)=>n(o,i,l,c)),a={};return r=r.apply(t,e),a[ke("asyncIterator")]=()=>a,s("next"),s("throw"),s("return"),a},at=(t,e,r)=>(e=t[ke("asyncIterator")])?e.call(t):(t=t[ke("iterator")](),e={},r=(n,s)=>(s=t[n])&&(e[n]=a=>new Promise((o,i,l)=>(a=s.call(t,a),l=a.done,Promise.resolve(a.value).then(c=>o({value:c,done:l}),i)))),r("next"),r("return"),e),ot={maxFileSize:4*1024*1024*1024-1,shardSize:2*1024*1024*1024},it=1179993927,lt="general.alignment",jt="split.no",ct="split.count",qt="split.tensors.count",Bt={0:1,1:1,2:2,3:2,4:4,5:4,6:4,7:1,10:8,11:8,12:8},ut=class extends Error{},zt=class{constructor(t){this.bytes=t,p(this,"pos",0),p(this,"view"),this.view=new DataView(t.buffer,t.byteOffset,t.byteLength)}need(t){if(this.pos+t>this.bytes.byteLength)throw new ut}u32(){this.need(4);let t=this.view.getUint32(this.pos,!0);return this.pos+=4,t}u16(){this.need(2);let t=this.view.getUint16(this.pos,!0);return this.pos+=2,t}u64(){this.need(8);let t=Number(this.view.getBigUint64(this.pos,!0));return this.pos+=8,t}skip(t){this.need(t),this.pos+=t}str(){let t=this.u64();this.need(t);let e=new TextDecoder().decode(this.bytes.subarray(this.pos,this.pos+t));return this.pos+=t,e}skipValue(t){if(t===8)this.skip(this.u64());else if(t===9){let e=this.u32(),r=this.u64();if(e===8||e===9)for(let n=0;n<r;n++)this.skipValue(e);else this.skip(r*this.typeSize(e))}else this.skip(this.typeSize(t))}slice(t){return this.bytes.slice(t,this.pos)}typeSize(t){let e=Bt[t];if(e===void 0)throw new Error(`Unknown GGUF type ${t}`);return e}},Wt=t=>{let e=new zt(t);if(e.u32()!==it)throw new Error("Not a GGUF file");let r=e.u32();if(r<2)throw new Error(`Unsupported GGUF version ${r}`);let n=e.u64(),s=e.u64(),a=[],o=32,i=0,l="",c="";for(let y=0;y<s;y++){let m=e.pos,f=e.str(),g=e.u32();f===lt&&g===4?o=e.u32():f===ct&&g===2?i=e.u16():f==="general.architecture"&&g===8?l=e.str():f==="general.type"&&g===8?c=e.str():e.skipValue(g),a.push({key:f,raw:e.slice(m)})}let u=[];for(let y=0;y<n;y++){let m=e.pos,f=e.str(),g=e.u32();e.skip(g*8+4);let v=e.slice(m);u.push({name:f,raw:v,offset:e.u64()})}let h=Math.ceil(e.pos/o)*o;return{version:r,splitCount:i,arch:l,type:c,kvs:a,tensors:u,alignment:o,dataStart:h}},dt=t=>d(void 0,null,function*(){let e=8388608;for(;;){e=Math.min(e,t.size);let r=new Uint8Array(yield t.slice(0,e).arrayBuffer());try{return Wt(r)}catch(n){if(!(n instanceof ut)||e===t.size)throw n;e*=4}}}),$t=t=>d(void 0,null,function*(){let e=yield dt(t);return{arch:e.arch,type:e.type,splitCount:e.splitCount,tensorNames:e.tensors.map(r=>r.name)}}),Gt=class{constructor(){p(this,"parts",[]),p(this,"length",0)}bytes(t){this.parts.push(t),this.length+=t.byteLength}num(t,e,r){let n=new Uint8Array(e);r(new DataView(n.buffer)),this.bytes(n)}u16(t){this.num(t,2,e=>e.setUint16(0,t,!0))}u32(t){this.num(t,4,e=>e.setUint32(0,t,!0))}i32(t){this.num(t,4,e=>e.setInt32(0,t,!0))}u64(t){this.num(t,8,e=>e.setBigUint64(0,BigInt(t),!0))}str(t){let e=new TextEncoder().encode(t);this.u64(e.byteLength),this.bytes(e)}finish(t){let e=Math.ceil(this.length/t)*t,r=new Uint8Array(e),n=0;for(let s of this.parts)r.set(s,n),n+=s.byteLength;return r}},Ht=t=>d(void 0,null,function*(){let{maxFileSize:e,shardSize:r}=ot;if(t.size<e)return[t];let n=yield dt(t);if(n.splitCount>1)throw new Error("A shard of a split GGUF is bigger than 4GB, please split the model into smaller shards");let{tensors:s,alignment:a,dataStart:o}=n,i=t.size-o,l=[],c=0;s.forEach((m,f)=>{let g=f+1<s.length?s[f+1].offset:i;if(g<m.offset||f===0&&m.offset!==0)throw new Error("GGUF tensors are not stored in order");(l.length===0||g-c>r)&&(l.push([]),c=m.offset),l[l.length-1].push(m)});let u=n.kvs.find(m=>m.key===lt),h=(t.name||"model").replace(/\.gguf$/i,""),y=m=>String(m).padStart(5,"0");return l.map((m,f)=>{let g=m[0].offset,v=f+1<l.length?l[f+1][0].offset:i,_=f===0?n.kvs.filter(F=>!F.key.startsWith("split.")):u?[u]:[],b=new Gt;b.u32(it),b.u32(n.version),b.u64(m.length),b.u64(_.length+3);for(let F of _)b.bytes(F.raw);b.str(jt),b.u32(2),b.u16(f),b.str(ct),b.u32(2),b.u16(l.length),b.str(qt),b.u32(5),b.i32(s.length);for(let F of m)b.bytes(F.raw),b.u64(F.offset-g);let S=b.finish(a),P=t.slice(o+g,o+v);return new File([S,P],`${h}-${y(f+1)}-of-${y(l.length)}.gguf`)})}),ft=1,ht={erro_evt:{name:"erro_evt",structName:"glue_msg_error",className:"GlueMsgError",fields:[{type:"str",name:"message",isNullable:!1}]},load_req:{name:"load_req",structName:"glue_msg_load_req",className:"GlueMsgLoadReq",fields:[{type:"arr_str",name:"model_paths",isNullable:!1},{type:"str",name:"mmproj_path",isNullable:!0},{type:"bool",name:"n_ctx_auto",isNullable:!1},{type:"bool",name:"use_mmap",isNullable:!1},{type:"bool",name:"use_mlock",isNullable:!1},{type:"int",name:"n_gpu_layers",isNullable:!1},{type:"bool",name:"token_embd_on_gpu",isNullable:!0},{type:"int",name:"rpc_mem_max",isNullable:!0},{type:"int",name:"n_ctx",isNullable:!1},{type:"int",name:"n_threads",isNullable:!1},{type:"str",name:"model_alias",isNullable:!0},{type:"int",name:"log_level",isNullable:!0},{type:"bool",name:"embeddings",isNullable:!0},{type:"bool",name:"offload_kqv",isNullable:!0},{type:"int",name:"n_batch",isNullable:!0},{type:"int",name:"n_ubatch",isNullable:!0},{type:"int",name:"n_parallel",isNullable:!0},{type:"str",name:"pooling_type",isNullable:!0},{type:"str",name:"rope_scaling_type",isNullable:!0},{type:"float",name:"rope_freq_base",isNullable:!0},{type:"float",name:"rope_freq_scale",isNullable:!0},{type:"float",name:"yarn_ext_factor",isNullable:!0},{type:"float",name:"yarn_attn_factor",isNullable:!0},{type:"float",name:"yarn_beta_fast",isNullable:!0},{type:"float",name:"yarn_beta_slow",isNullable:!0},{type:"int",name:"yarn_orig_ctx",isNullable:!0},{type:"str",name:"cache_type_k",isNullable:!0},{type:"str",name:"cache_type_v",isNullable:!0},{type:"bool",name:"kv_unified",isNullable:!0},{type:"bool",name:"flash_attn",isNullable:!0},{type:"bool",name:"swa_full",isNullable:!0},{type:"int",name:"n_ctx_checkpoints",isNullable:!0},{type:"int",name:"checkpoint_min_step",isNullable:!0},{type:"str",name:"chat_template",isNullable:!0},{type:"bool",name:"jinja",isNullable:!0},{type:"arr_str",name:"default_template_kwargs_keys",isNullable:!0},{type:"arr_str",name:"default_template_kwargs_vals",isNullable:!0},{type:"bool",name:"reasoning",isNullable:!0},{type:"int",name:"image_min_tokens",isNullable:!0},{type:"int",name:"image_max_tokens",isNullable:!0},{type:"bool",name:"warmup",isNullable:!0},{type:"bool",name:"no_kv_offload",isNullable:!0},{type:"bool",name:"mmproj_offload",isNullable:!0},{type:"bool",name:"cont_batching",isNullable:!0},{type:"int",name:"n_keep",isNullable:!0},{type:"bool",name:"ctx_shift",isNullable:!0},{type:"bool",name:"cache_idle_slots",isNullable:!0},{type:"int",name:"n_cache_reuse",isNullable:!0},{type:"arr_str",name:"lora_paths",isNullable:!0},{type:"arr_float",name:"lora_scales",isNullable:!0},{type:"bool",name:"lora_init_without_apply",isNullable:!0},{type:"str",name:"spec_draft_model",isNullable:!0},{type:"int",name:"spec_draft_ngl",isNullable:!0},{type:"int",name:"spec_draft_n_max",isNullable:!0},{type:"int",name:"spec_draft_n_min",isNullable:!0},{type:"float",name:"spec_draft_p_min",isNullable:!0},{type:"int",name:"spec_draft_threads",isNullable:!0},{type:"int",name:"spec_draft_threads_batch",isNullable:!0},{type:"str",name:"spec_type",isNullable:!0},{type:"int",name:"spec_ngram_simple_size_n",isNullable:!0},{type:"int",name:"spec_ngram_simple_size_m",isNullable:!0},{type:"int",name:"spec_ngram_simple_min_hits",isNullable:!0},{type:"int",name:"spec_ngram_mod_n_min",isNullable:!0},{type:"int",name:"spec_ngram_mod_n_max",isNullable:!0},{type:"int",name:"spec_ngram_mod_n_match",isNullable:!0},{type:"arr_str",name:"kv_overrides_keys",isNullable:!0},{type:"arr_str",name:"kv_overrides_vals",isNullable:!0},{type:"int",name:"reasoning_budget_tokens",isNullable:!0},{type:"str",name:"reasoning_budget_message",isNullable:!0},{type:"str",name:"reasoning_format",isNullable:!0},{type:"bool",name:"skip_chat_parsing",isNullable:!0},{type:"bool",name:"prefill_assistant",isNullable:!0}]},load_res:{name:"load_res",structName:"glue_msg_load_res",className:"GlueMsgLoadRes",fields:[{type:"bool",name:"success",isNullable:!1},{type:"int",name:"n_rpc_workers",isNullable:!1},{type:"int",name:"n_ctx",isNullable:!1},{type:"int",name:"n_batch",isNullable:!1},{type:"int",name:"n_ubatch",isNullable:!1},{type:"int",name:"n_vocab",isNullable:!1},{type:"int",name:"n_ctx_train",isNullable:!1},{type:"int",name:"n_embd",isNullable:!1},{type:"int",name:"n_layer",isNullable:!1},{type:"arr_str",name:"metadata_key",isNullable:!1},{type:"arr_str",name:"metadata_val",isNullable:!1},{type:"int",name:"token_bos",isNullable:!1},{type:"int",name:"token_eos",isNullable:!1},{type:"int",name:"token_eot",isNullable:!1},{type:"arr_int",name:"list_tokens_eog",isNullable:!1},{type:"bool",name:"add_bos_token",isNullable:!1},{type:"bool",name:"add_eos_token",isNullable:!1},{type:"bool",name:"has_encoder",isNullable:!1},{type:"int",name:"token_decoder_start",isNullable:!1},{type:"str",name:"media_marker",isNullable:!1},{type:"bool",name:"has_image_input",isNullable:!1},{type:"bool",name:"has_audio_input",isNullable:!1},{type:"bool",name:"has_video_input",isNullable:!1},{type:"bool",name:"has_audio_output",isNullable:!1},{type:"bool",name:"has_chat",isNullable:!1},{type:"bool",name:"has_audio_stream",isNullable:!1},{type:"bool",name:"has_live_asr",isNullable:!1},{type:"bool",name:"has_audio_duplex",isNullable:!1},{type:"int",name:"audio_input_rate",isNullable:!1},{type:"int",name:"audio_output_rate",isNullable:!1},{type:"int",name:"audio_output_channels",isNullable:!1},{type:"arr_str",name:"audio_voices",isNullable:!1}]},cmpl_req:{name:"cmpl_req",structName:"glue_msg_completion_req",className:"GlueMsgCompletionReq",fields:[{type:"bool",name:"is_chat",isNullable:!1},{type:"bool",name:"is_asr",isNullable:!1},{type:"str",name:"data_json",isNullable:!1},{type:"arr_raw",name:"files",isNullable:!1}]},cmpl_res:{name:"cmpl_res",structName:"glue_msg_completion_res",className:"GlueMsgCompletionRes",fields:[{type:"bool",name:"success",isNullable:!1},{type:"int",name:"req_id",isNullable:!1}]},embd_req:{name:"embd_req",structName:"glue_msg_embedding_req",className:"GlueMsgEmbeddingReq",fields:[{type:"str",name:"data_json",isNullable:!1},{type:"arr_raw",name:"files",isNullable:!1}]},embd_res:{name:"embd_res",structName:"glue_msg_embedding_res",className:"GlueMsgEmbeddingRes",fields:[{type:"bool",name:"success",isNullable:!1},{type:"str",name:"message",isNullable:!1},{type:"int",name:"req_id",isNullable:!1}]},rrnk_req:{name:"rrnk_req",structName:"glue_msg_rerank_req",className:"GlueMsgRerankReq",fields:[{type:"str",name:"data_json",isNullable:!1}]},rrnk_res:{name:"rrnk_res",structName:"glue_msg_rerank_res",className:"GlueMsgRerankRes",fields:[{type:"bool",name:"success",isNullable:!1},{type:"int",name:"req_id",isNullable:!1}]},sys1_req:{name:"sys1_req",structName:"glue_msg_systemone_req",className:"GlueMsgSystemoneReq",fields:[{type:"str",name:"data_json",isNullable:!1}]},sys1_res:{name:"sys1_res",structName:"glue_msg_systemone_res",className:"GlueMsgSystemoneRes",fields:[{type:"bool",name:"success",isNullable:!1},{type:"int",name:"req_id",isNullable:!1}]},tts__req:{name:"tts__req",structName:"glue_msg_tts_req",className:"GlueMsgTtsReq",fields:[{type:"str",name:"data_json",isNullable:!1},{type:"arr_raw",name:"files",isNullable:!1}]},tts__res:{name:"tts__res",structName:"glue_msg_tts_res",className:"GlueMsgTtsRes",fields:[{type:"bool",name:"success",isNullable:!1},{type:"str",name:"message",isNullable:!1},{type:"int",name:"req_id",isNullable:!1}]},rtst_req:{name:"rtst_req",structName:"glue_msg_realtime_start_req",className:"GlueMsgRealtimeStartReq",fields:[{type:"str",name:"data_json",isNullable:!1}]},rtst_res:{name:"rtst_res",structName:"glue_msg_realtime_start_res",className:"GlueMsgRealtimeStartRes",fields:[{type:"bool",name:"success",isNullable:!1},{type:"str",name:"message",isNullable:!1},{type:"int",name:"req_id",isNullable:!1}]},rtsd_req:{name:"rtsd_req",structName:"glue_msg_realtime_send_req",className:"GlueMsgRealtimeSendReq",fields:[{type:"int",name:"req_id",isNullable:!1},{type:"str",name:"data_json",isNullable:!1}]},rtsd_res:{name:"rtsd_res",structName:"glue_msg_realtime_send_res",className:"GlueMsgRealtimeSendRes",fields:[{type:"bool",name:"success",isNullable:!1}]},gres_req:{name:"gres_req",structName:"glue_msg_get_result_req",className:"GlueMsgGetResultReq",fields:[{type:"int",name:"req_id",isNullable:!1}]},gres_res:{name:"gres_res",structName:"glue_msg_get_result_res",className:"GlueMsgGetResultRes",fields:[{type:"bool",name:"success",isNullable:!1},{type:"bool",name:"has_more",isNullable:!1},{type:"bool",name:"is_error",isNullable:!1},{type:"str",name:"data_json",isNullable:!1},{type:"raw",name:"data_raw",isNullable:!1}]},cncl_req:{name:"cncl_req",structName:"glue_msg_cancel_req",className:"GlueMsgCancelReq",fields:[{type:"int",name:"req_id",isNullable:!1}]},cncl_res:{name:"cncl_res",structName:"glue_msg_cancel_res",className:"GlueMsgCancelRes",fields:[{type:"bool",name:"success",isNullable:!1}]},slsv_req:{name:"slsv_req",structName:"glue_msg_slot_save_req",className:"GlueMsgSlotSaveReq",fields:[{type:"int",name:"id_slot",isNullable:!1}]},slsv_res:{name:"slsv_res",structName:"glue_msg_slot_save_res",className:"GlueMsgSlotSaveRes",fields:[{type:"bool",name:"success",isNullable:!1},{type:"str",name:"message",isNullable:!1},{type:"int",name:"n_tokens",isNullable:!1},{type:"raw",name:"data",isNullable:!1}]},slrs_req:{name:"slrs_req",structName:"glue_msg_slot_restore_req",className:"GlueMsgSlotRestoreReq",fields:[{type:"int",name:"id_slot",isNullable:!1},{type:"raw",name:"data",isNullable:!1}]},slrs_res:{name:"slrs_res",structName:"glue_msg_slot_restore_res",className:"GlueMsgSlotRestoreRes",fields:[{type:"bool",name:"success",isNullable:!1},{type:"str",name:"message",isNullable:!1},{type:"int",name:"n_tokens",isNullable:!1}]},tokn_req:{name:"tokn_req",structName:"glue_msg_tokenize_req",className:"GlueMsgTokenizeReq",fields:[{type:"str",name:"data_json",isNullable:!1}]},tokn_res:{name:"tokn_res",structName:"glue_msg_tokenize_res",className:"GlueMsgTokenizeRes",fields:[{type:"str",name:"data_json",isNullable:!1}]},dtkn_req:{name:"dtkn_req",structName:"glue_msg_detokenize_req",className:"GlueMsgDetokenizeReq",fields:[{type:"str",name:"data_json",isNullable:!1}]},dtkn_res:{name:"dtkn_res",structName:"glue_msg_detokenize_res",className:"GlueMsgDetokenizeRes",fields:[{type:"str",name:"data_json",isNullable:!1}]},tbop_req:{name:"tbop_req",structName:"glue_msg_test_backend_ops_req",className:"GlueMsgTestBackendOpsReq",fields:[{type:"arr_str",name:"args",isNullable:!1}]},tbop_res:{name:"tbop_res",structName:"glue_msg_test_backend_ops_res",className:"GlueMsgTestBackendOpsRes",fields:[{type:"int",name:"retcode",isNullable:!1},{type:"bool",name:"success",isNullable:!1}]}},Z=new Uint8Array([71,76,85,69]),Se=0,Vt=1,Jt=2,Yt=3,Kt=4,Qt=5,Xt=6,Zt=7,en=8,tn=9,nn=10,mt={str:Kt,int:Jt,float:Yt,bool:Vt,raw:Qt,arr_str:tn,arr_int:Zt,arr_float:en,arr_bool:Xt,arr_raw:nn,null:Se};function rn(t){let e=0,r=new DataView(t.buffer),n=()=>{let _=r.getUint32(e,!0);return e+=4,_},s=()=>{let _=r.getInt32(e,!0);return e+=4,_},a=()=>{let _=r.getFloat32(e,!0);return e+=4,_},o=()=>n()!==0,i=_=>{let b=_??n(),S=new TextDecoder().decode(t.slice(e,e+b));return e+=b,S},l=()=>{let _=n(),b=t.slice(e,e+_);return e+=_,b},c=_=>{let b=n(),S=new Array(b);for(let P=0;P<b;P++)S[P]=_();return S},u=()=>null,h=_=>{switch(_.type){case"str":return i();case"int":return s();case"float":return a();case"bool":return o();case"raw":return l();case"arr_str":return c(i);case"arr_int":return c(s);case"arr_float":return c(a);case"arr_bool":return c(o);case"arr_raw":return c(l);case"null":return u()}},y=t[0]===Z[0]&&t[1]===Z[1]&&t[2]===Z[2]&&t[3]===Z[3];if(e+=4,!y)throw new Error("Invalid magic number");if(n()!==ft)throw new Error("Invalid version number");let f=i(8),g=ht[f];if(!g)throw new Error(`Unknown message name: ${f}`);let v={_name:f};for(let _ of g.fields){let b=n();if(b===Se){if(!_.isNullable)throw new Error(`${f}: Expect field ${_.name} to be non-nullable`);v[_.name]=null;continue}if(b!==mt[_.type])throw new Error(`${f}: Expect field ${_.name} to have type ${_.type}`);v[_.name]=h(_)}return v}function sn(t){let e=ht[t._name];if(!e)throw new Error(`Unknown message name: ${t._name}`);let r=[],n=f=>{let g=new ArrayBuffer(4);new DataView(g).setUint32(0,f,!0),r.push(new Uint8Array(g))},s=f=>{let g=new ArrayBuffer(4);new DataView(g).setInt32(0,f,!0),r.push(new Uint8Array(g))},a=f=>{let g=new ArrayBuffer(4);new DataView(g).setFloat32(0,f,!0),r.push(new Uint8Array(g))},o=f=>{n(f?1:0)},i=f=>{let g=new TextEncoder().encode(f);n(g.byteLength),r.push(g)},l=f=>{n(f.byteLength),r.push(f)},c=(f,g)=>{n(f.length);for(let v of f)g(v)},u=()=>{};r.push(Z),n(ft);{let f=new TextEncoder().encode(t._name);r.push(f)}for(let f of e.fields){let g=t[f.name];if(!f.isNullable&&g==null)throw new Error(`${t._name}: Expect field ${f.name} to be non-nullable`);if(g==null){n(Se);continue}switch(n(mt[f.type]),f.type){case"str":i(g);break;case"int":s(g);break;case"float":a(g);break;case"bool":o(g);break;case"raw":l(g);break;case"arr_str":c(g,i);break;case"arr_int":c(g,s);break;case"arr_float":c(g,a);break;case"arr_bool":c(g,o);break;case"arr_raw":c(g,l);break;case"null":u();break}}let h=r.reduce((f,g)=>f+g.byteLength,0),y=new Uint8Array(h),m=0;for(let f of r)y.set(f,m),m+=f.byteLength;return y}var Jn=new TextDecoder,De=/-(\d{5})-of-(\d{5})\.gguf(?:\?.*)?$/,je=t=>{let e=t.match(De);return e?{baseURL:t.replace(De,""),current:parseInt(e[1]),total:parseInt(e[2])}:{baseURL:t,current:1,total:1}},an=t=>{t.every(r=>!!r.name)&&t.length>1&&t.sort((n,s)=>{let a=je(n.name),o=je(s.name);return a.current-o.current})},on=t=>new Promise(e=>setTimeout(e,t)),qe=t=>typeof document>"u"?new URL(t,self.location.href).href:new URL(t,document.baseURI).href,Be=(t,e)=>Array(Math.max(e-String(t).length+1,0)).join("0")+t,fe=t=>t.reduce((e,r)=>e+r,0),ie=t=>!!t?.startsWith,pt="mmproj.gguf",gt="draft.gguf",ze=t=>d(void 0,null,function*(){let e;try{e=yield $t(t)}catch{return{role:"model"}}if(e.arch==="clip")return{role:"mmproj"};if(e.type==="adapter")return{role:"lora"};if(e.arch==="dflash")return{role:"draft",spec_type:"draft-dflash"};if(e.arch==="eagle3")return{role:"draft",spec_type:"draft-eagle3"};if(e.splitCount<=1){let r=new Set,n=new Set;for(let s of e.tensorNames){let a=s.match(/^blk\.(\d+)\.(nextn\.)?/);a&&(r.add(a[1]),a[2]&&n.add(a[1]))}if(n.size>0&&[...r].every(s=>n.has(s)))return{role:"draft",spec_type:"draft-mtp"}}return{role:"model"}}),ln=(t,e,...r)=>d(void 0,[t,e,...r],function*(n,s,a=[]){let o=[],i=null,l=null,c=[...a],u=(v,_)=>{if(l)throw new Error("More than one speculative draft model is given");l={blob:v,spec_type:_}};if(s){let v=yield ze(s);u(s,v.role==="draft"?v.spec_type:"draft-simple")}for(let v of n){let _=yield ze(v);if(_.role==="mmproj"){if(i)throw new Error("More than one mmproj file is given");i=v}else _.role==="lora"?c.push(v):_.role==="draft"?u(v,_.spec_type):o.push(v)}if(o.length===0)throw new Error("No model file is given");o.length===1&&o.splice(0,1,...yield Ht(o[0])),an(o);let h=o.map((v,_)=>({blob:v,name:`model-${Be(_+1,5)}-of-${Be(o.length,5)}.gguf`})),y=i?{blob:i,name:pt}:null,m=l,f=m?{blob:m.blob,name:gt,spec_type:m.spec_type}:null,g=c.map((v,_)=>({blob:v,name:`lora-${_+1}.gguf`}));return{llm:h,mmproj:y,draft:f,loras:g,all:[...h,...y?[y]:[],...f?[{blob:f.blob,name:f.name}]:[],...g]}}),We=()=>(t=>d(void 0,null,function*(){try{return typeof MessageChannel<"u"&&new MessageChannel().port1.postMessage(new SharedArrayBuffer(1)),WebAssembly.validate(t)}catch{return!1}}))(new Uint8Array([0,97,115,109,1,0,0,0,1,4,1,96,0,0,3,2,1,0,5,4,1,3,1,1,10,11,1,9,0,65,0,254,16,2,0,26,11])),cn=()=>d(void 0,null,function*(){return WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,4,1,96,0,0,3,2,1,0,10,8,1,6,0,6,64,25,11,11]))}),un=()=>d(void 0,null,function*(){return WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11]))}),oe=()=>!!WebAssembly.Suspending,$e=()=>!!navigator.gpu,_t=()=>WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,15,1,13,0,65,0,253,15,65,0,253,15,253,128,2,11])),dn=()=>d(void 0,null,function*(){if(!(yield cn()))throw new Error("WebAssembly runtime does not support exception handling");if(!(yield un()))throw new Error("WebAssembly runtime does not support SIMD")}),he=()=>!!navigator.userAgent.match(/Firefox\/([0-9\.]+)(?:\s|$)/),fn=/^.*\.gguf(?:\?.*)?$/,hn=t=>fn.test(t),yt=()=>!!navigator.userAgent.match(/Version\/([0-9\._]+).*Mobile.*Safari.*/),wt=t=>{let e=URL.createObjectURL(ie(t)?new Blob([t],{type:"text/javascript"}):t);return new Worker(e,{type:"module"})},mn=t=>(...e)=>{let r=[],n,s;return r.push(new Promise((a,o)=>{n=a,s=o})),t(...e,(a,o,i)=>{if(i){s(i);return}n([a,o]),r.push(new Promise((l,c)=>{n=l,s=c}))}),(function(){return Ne(this,null,function*(){let a;for(let o=0,i=!1;!i;o++)[a,i]=yield new V(r[o]),delete r[o],a!==void 0&&(yield a)})})()},se=t=>oe()||t,pn=()=>!oe()||!_t(),Ge=16,He={autoMinSize:2.5*1024*1024*1024,mainMemMax:3584},me="b12637-0b51bb2",gn=`// Start the main llama.cpp
let wllamaMalloc;
let wllamaStart;
let wllamaAction;
let wllamaExit;
let wllamaDebug;
let wllamaRpcServe;

let Module = null;
let lastStack = '';
let isAborted = false;
let hasMultithread = false;

//////////////////////////////////////////////////////////////
// UTILS
//////////////////////////////////////////////////////////////

// send message back to main thread
const msg = (data, transfer) => postMessage(data, transfer);

// Convert CPP log into JS log
const cppLogToJSLog = (line) => {
  const matched = line.match(/@@(DEBUG|INFO|WARN|ERROR)@@(.*)/);
  return !!matched
    ? {
        level: (matched[1] === 'INFO' ? 'debug' : matched[1]).toLowerCase(),
        text: matched[2],
      }
    : { level: 'log', text: line };
};

const getHeapU8 = () => {
  const buffer = Module.wasmMemory.buffer;
  return new Uint8Array(buffer);
};

// Get module config that forwards stdout/err to main thread
const getWModuleConfig = (_argMainScriptBlob, wasmModule) => {
  var pathConfig = RUN_OPTIONS.pathConfig;
  var pthreadPoolSize = RUN_OPTIONS.nbThread;
  var argMainScriptBlob = _argMainScriptBlob;

  hasMultithread = pthreadPoolSize > 1;

  msg({
    verb: 'console.debug',
    args: [
      \`Multithread enabled: \${hasMultithread}, pthreadPoolSize: \${pthreadPoolSize}\`,
    ],
  });

  if (!pathConfig['wllama.wasm']) {
    throw new Error('"wllama.wasm" is missing in pathConfig');
  }
  return {
    noInitialRun: true,
    // wasm is compiled by main thread; onSuccess needs the module to share it with pthreads
    instantiateWasm: function (imports, onSuccess) {
      WebAssembly.instantiate(wasmModule, imports)
        .then((instance) => onSuccess(instance, wasmModule))
        .catch(handleError);
      return {};
    },
    print: function (text) {
      if (arguments.length > 1)
        text = Array.prototype.slice.call(arguments).join(' ');
      msg({ verb: 'console.log', args: [text] });
    },
    printErr: function (text) {
      if (arguments.length > 1)
        text = Array.prototype.slice.call(arguments).join(' ');
      if (text.startsWith('@@STACK@@')) {
        lastStack = text.slice('@@STACK@@'.length);
        return;
      }
      const logLine = cppLogToJSLog(text);
      msg({ verb: 'console.' + logLine.level, args: [logLine.text] });
    },
    locateFile: function (filename, basePath) {
      const p = pathConfig[filename];
      const truncate = (str) =>
        str.length > 128 ? \`\${str.substr(0, 128)}...\` : str;
      if (filename.match(/wllama\\.worker\\.js/)) {
        msg({
          verb: 'console.error',
          args: [
            '"wllama.worker.js" is removed from v2.2.1. Hint: make sure to clear browser\\'s cache.',
          ],
        });
      } else {
        msg({
          verb: 'console.debug',
          args: [\`Loading "\${filename}" from "\${truncate(p)}"\`],
        });
        return p;
      }
    },
    mainScriptUrlOrBlob: hasMultithread
      ? argMainScriptBlob
      : 'throw new Error("Multithreading is not enabled")',
    pthreadPoolSize: hasMultithread ? pthreadPoolSize : 0,
    wasmMemory: hasMultithread ? getWasmMemory() : null,
    onAbort: function (reason) {
      isAborted = true;
      rpcFailAll();
      // the reason can be an Error (for example a failed wasm instantiate)
      const message = reason?.message ?? String(reason);
      msg({ verb: 'signal.abort', args: ['abort', message, lastStack, null] });
    },
    onExit: function (code) {
      isAborted = true;
      const callstack = new Error().stack.toString();
      msg({
        verb: 'signal.abort',
        args: ['abort', 'exit(' + code + ')', callstack, null],
      });
    },
  };
};

// Get the memory to be used by wasm. (Only used in multi-thread mode)
// Because we have a weird OOM issue on iOS, we need to try some values
// See: https://github.com/emscripten-core/emscripten/issues/19144
//      https://github.com/godotengine/godot/issues/70621
const getWasmMemory = () => {
  let minBytes = 128 * 1024 * 1024;
  let maxBytes = 4096 * 1024 * 1024;
  let stepBytes = 128 * 1024 * 1024;
  while (maxBytes > minBytes) {
    try {
      const wasmMemory = new WebAssembly.Memory({
        initial: minBytes / 65536,
        maximum: maxBytes / 65536,
        shared: true,
      });
      return wasmMemory;
    } catch (e) {
      maxBytes -= stepBytes;
      continue; // retry
    }
  }
  throw new Error('Cannot allocate WebAssembly.Memory');
};

//////////////////////////////////////////////////////////////
// HEAPFS PATCH
//////////////////////////////////////////////////////////////

/**
 * By default, emscripten uses memfs. The way it works is by
 * allocating new Uint8Array in javascript heap. This is not good
 * because it requires files to be copied to wasm heap each time
 * a file is read.
 *
 * HeapFS is an alternative, which resolves this problem by
 * allocating space for file directly inside wasm heap. This
 * allows us to mmap without doing any copy.
 *
 * For llama.cpp, this is great because we use MAP_SHARED
 *
 * Ref: https://github.com/ngxson/wllama/pull/39
 * Ref: https://github.com/emscripten-core/emscripten/blob/main/src/library_memfs.js
 */

const fsNameToFile = {}; // map Name => File
const fsIdToFile = {}; // map ID => File
let currFileId = 0;

// Patch and redirect memfs calls to wllama
const patchHeapFS = () => {
  const m = Module;
  // save functions
  m.MEMFS.stream_ops._read = m.MEMFS.stream_ops.read;
  m.MEMFS.stream_ops._write = m.MEMFS.stream_ops.write;
  m.MEMFS.stream_ops._llseek = m.MEMFS.stream_ops.llseek;
  m.MEMFS.stream_ops._allocate = m.MEMFS.stream_ops.allocate;
  m.MEMFS.stream_ops._mmap = m.MEMFS.stream_ops.mmap;
  m.MEMFS.stream_ops._msync = m.MEMFS.stream_ops.msync;

  const patchStream = (stream) => {
    const name = stream.node.name;
    if (fsNameToFile[name]) {
      const f = fsNameToFile[name];
      const ptr = Number(f.ptr);
      stream.node.contents = getHeapU8().subarray(ptr, ptr + f.size);
      stream.node.usedBytes = f.size;
    }
  };

  // replace "read" functions
  m.MEMFS.stream_ops.read = function (
    stream,
    buffer,
    offset,
    length,
    position
  ) {
    patchStream(stream);
    return m.MEMFS.stream_ops._read(stream, buffer, offset, length, position);
  };
  m.MEMFS.ops_table.file.stream.read = m.MEMFS.stream_ops.read;

  // replace "llseek" functions
  m.MEMFS.stream_ops.llseek = function (stream, offset, whence) {
    patchStream(stream);
    return m.MEMFS.stream_ops._llseek(stream, offset, whence);
  };
  m.MEMFS.ops_table.file.stream.llseek = m.MEMFS.stream_ops.llseek;

  // replace "mmap" functions
  m.MEMFS.stream_ops.mmap = function (stream, length, position, prot, flags) {
    patchStream(stream);
    const name = stream.node.name;
    if (fsNameToFile[name]) {
      const f = fsNameToFile[name];
      const mmapPtr = f.ptr + position;
      return {
        ptr: mmapPtr,
        allocated: false,
      };
    } else {
      return m.MEMFS.stream_ops._mmap(stream, length, position, prot, flags);
    }
  };
  m.MEMFS.ops_table.file.stream.mmap = m.MEMFS.stream_ops.mmap;

  // mount FS
  m.FS.mkdir('/models');
  m.FS.mount(m.MEMFS, { root: '.' }, '/models');
};

// Allocate a new file in wllama heapfs, returns file ID
const heapfsAlloc = (name, size, allocBuffer) => {
  if (size < 1) {
    throw new Error('File size must be bigger than 0');
  }
  const m = Module;
  // >>> 0: a wasm32 pointer above 2GB arrives as a negative number
  const ptr = allocBuffer ? m.mmapAlloc(size) >>> 0 : 0;
  const file = {
    ptr: ptr,
    size: size,
    id: currFileId++,
  };
  fsIdToFile[file.id] = file;
  fsNameToFile[name] = file;
  return file.id;
};

// Add new file to wllama heapfs, return number of written bytes
const heapfsWrite = (id, buffer, offset) => {
  if (fsIdToFile[id]) {
    const { ptr, size } = fsIdToFile[id];
    const afterWriteByte = offset + buffer.byteLength;
    if (afterWriteByte > size) {
      throw new Error(
        \`File ID \${id} write out of bound, afterWriteByte = \${afterWriteByte} while size = \${size}\`
      );
    }
    getHeapU8().set(buffer, Number(ptr) + offset);
    return buffer.byteLength;
  } else {
    throw new Error(\`File ID \${id} not found in heapfs\`);
  }
};

//////////////////////////////////////////////////////////////
// ASYNC FILE READ
//////////////////////////////////////////////////////////////

let isAwaitReading = false;
let pendingReadPromise = null;
let pendingReadResolve = null;
let pendingReadReject = null;

const _stripModelsPrefix = (path) => path.replace(/^\\/?models\\//, '');

// reads are split in chunks of READ_CHUNK at most (postMessage cannot send an ArrayBuffer bigger than 2GB).
// Each chunk is a new ArrayBuffer, garbage once copied to the heap: small chunks keep that garbage small while loading.
// llama.cpp uploads the weights to the GPU and to rpc workers in reads of 1MB, one round trip to the main thread each,
// so sequential reads get a read-ahead that grows (8 times the read, then 4 times more each time) up to READ_CHUNK; other reads (small tensors, the loader jumps between them) get only what they ask for
const READ_CHUNK = 32 * 1024 * 1024;
let readAhead = null; // { name, offset, bytes }: the rest of the last chunk
let seqName = null; // the next sequential read is name at seqNext
let seqNext = -1;
let seqWindow = 0;

// Files of the OPFS cache are read with a sync access handle, straight into the heap: no Blob, no round trip to the main thread
// (12-25x faster on Android). It is opened when needed and closed after each wasm call, so the cache can change the file in between
const opfsFiles = {}; // name -> { path (in OPFS), size, access, failed }

// returns the number of bytes read, or -1 to read the Blob instead
const opfsRead = async (name, offset, req_size, out_ptr) => {
  const f = opfsFiles[name];
  if (!f || f.failed) return -1;
  try {
    if (!f.access) {
      let dir = await navigator.storage.getDirectory();
      for (const d of f.path.slice(0, -1))
        dir = await dir.getDirectoryHandle(d);
      const handle = await dir.getFileHandle(f.path[f.path.length - 1]);
      f.access = await handle.createSyncAccessHandle({ mode: 'read-only' });
      if (f.access.getSize() !== f.size) {
        throw new Error('the file in the cache changed');
      }
      if (!f.used) {
        f.used = true;
        msg({
          verb: 'console.debug',
          args: [\`Reading \${name} with an OPFS sync access handle\`],
        });
      }
    }
    return f.access.read(getHeapU8().subarray(out_ptr, out_ptr + req_size), {
      at: offset,
    });
  } catch (err) {
    // for example: another tab has the file open, or the browser does not have sync access handles
    f.failed = true;
    msg({
      verb: 'console.warn',
      args: [
        \`Cannot read \${name} with an OPFS sync access handle, reading the Blob instead: \${err}\`,
      ],
    });
    return -1;
  }
};

const opfsCloseAll = () => {
  for (const f of Object.values(opfsFiles)) {
    if (f.access) {
      try {
        f.access.close();
      } catch {}
      f.access = null;
    }
  }
};

// Called from EM_ASYNC_JS stub in cpp/wllama-patch.cpp (path is already a JS string)
const _wllama_js_file_read = async (path, offset, req_size, out_ptr) => {
  const name = _stripModelsPrefix(path);
  const n = await opfsRead(name, offset, req_size, out_ptr);
  if (n >= 0) return n;
  let total = 0;
  while (total < req_size) {
    const pos = offset + total;
    const left = req_size - total;
    const ra = readAhead;
    if (
      ra &&
      ra.name === name &&
      pos >= ra.offset &&
      pos < ra.offset + ra.bytes.length
    ) {
      const start = pos - ra.offset;
      const n = Math.min(left, ra.bytes.length - start);
      getHeapU8().set(ra.bytes.subarray(start, start + n), out_ptr + total);
      total += n;
      seqName = name;
      seqNext = pos + n;
      continue;
    }
    const sequential = name === seqName && pos === seqNext;
    seqWindow = sequential ? Math.max(seqWindow * 4, left * 8) : 0;
    const size = Math.min(READ_CHUNK, Math.max(left, seqWindow));
    const bytes = await readFileBytes(name, pos, size);
    const n = Math.min(left, bytes.length);
    getHeapU8().set(bytes.subarray(0, n), out_ptr + total);
    total += n;
    readAhead = bytes.length > n ? { name, offset: pos, bytes } : null;
    seqName = name;
    seqNext = pos + n;
    if (n < left && bytes.length < size) break; // end of file
  }
  return total;
};

const readFileBytes = async (name, offset, req_size) => {
  pendingReadPromise = new Promise((res, rej) => {
    pendingReadResolve = res;
    pendingReadReject = rej;
  });
  isAwaitReading = true;

  postMessage({ verb: 'fs.read_req', args: [name, offset, req_size] });

  let data;
  try {
    data = await pendingReadPromise;
  } finally {
    isAwaitReading = false;
    pendingReadPromise = null; // do not keep the read buffer alive
    pendingReadResolve = null;
    pendingReadReject = null;
  }
  return new Uint8Array(data);
};

//////////////////////////////////////////////////////////////
// MAIN CODE
//////////////////////////////////////////////////////////////

const callWrapper = (name, ret, args, isAsync) => {
  const fn = Module.cwrap(
    name,
    ret,
    args,
    isAsync ? { async: true } : undefined
  );
  return async (action, req) => {
    // console.log(\`Calling \${name} with action:\`, action, 'and req:', req);
    let result;
    try {
      if (args.length === 2) {
        result = isAsync ? await fn(action, req) : fn(action, req);
      } else {
        result = fn();
      }
    } catch (ex) {
      console.error(ex);
      throw ex;
    }
    return result;
  };
};

// re-entering the wasm while a call is suspended (JSPI / asyncify) corrupts its state, so only one call runs at a time and the rest wait in the queue
let wasmCallBusy = false;
const wasmCallQueue = [];

const runWasmCall = async (callbackId, fn) => {
  if (isAborted) {
    // the wasm is dead, fail fast instead of calling into it
    msg({ callbackId, err: 'wllama has crashed, please reload the module' });
    return;
  }
  if (wasmCallBusy) {
    wasmCallQueue.push({ callbackId, fn });
    return;
  }
  wasmCallBusy = true;
  try {
    await fn();
  } finally {
    opfsCloseAll();
    wasmCallBusy = false;
    if (isAborted) {
      // do not touch the wasm again after it aborted; the main thread already rejected the queued tasks
      wasmCallQueue.length = 0;
    } else {
      const next = wasmCallQueue.shift();
      if (next) runWasmCall(next.callbackId, next.fn);
    }
  }
};

const runAction = async (data) => {
  const { args, callbackId } = data;
  const argAction = args[0];
  const argEncodedMsg = args[1];
  try {
    // >>> 0: a wasm32 pointer above 2GB arrives as a negative number
    const inputPtr = (await wllamaMalloc(argEncodedMsg.byteLength, 0)) >>> 0;
    // copy data to wasm heap
    const inputBuffer = new Uint8Array(
      getHeapU8().buffer,
      Number(inputPtr),
      argEncodedMsg.byteLength
    );
    inputBuffer.set(argEncodedMsg, 0);
    const outputPtr = (await wllamaAction(argAction, inputPtr)) >>> 0;
    if (!Number(outputPtr)) {
      msg({
        callbackId,
        err: \`Action "\${argAction}" failed, see the native log\`,
      });
      return;
    }
    // length of output buffer is written at the first 4 bytes of input buffer
    const outputLen = new Uint32Array(
      getHeapU8().buffer,
      Number(inputPtr),
      1
    )[0];
    // copy the output buffer to JS heap
    const outputBuffer = new Uint8Array(outputLen);
    const outputSrcView = new Uint8Array(
      getHeapU8().buffer,
      Number(outputPtr),
      outputLen
    );
    outputBuffer.set(outputSrcView, 0); // copy it
    msg({ callbackId, result: outputBuffer }, [outputBuffer.buffer]);
  } catch (err) {
    handleError(err);
  }
};

function handleError(err) {
  // If WASM already aborted, onAbort already sent signal.abort; skip to avoid
  // re-reporting the resulting WebAssembly.RuntimeError as a JS exception.
  if (isAborted) return;

  const message = err ? err.message || String(err) : 'Unknown error';
  const stack = err ? err.stack || String(err) : '';
  msg({
    verb: 'signal.abort',
    args: ['exception', message, stack, err],
  });
}

onmessage = async (e) => {
  if (!e.data) return;
  const { verb, args, callbackId } = e.data;

  // fs.read_res arrives while wasm is JSPI-suspended; resolve the pending promise.
  if (verb === 'fs.read_res') {
    if (pendingReadResolve) {
      pendingReadResolve(args[0]);
    }
    return;
  }

  // Guard: while awaiting a file read, reject any other incoming task.
  if (isAwaitReading) {
    if (callbackId) {
      msg({
        callbackId,
        err: 'Worker is suspended waiting for file data (JSPI)',
      });
    }
    return;
  }

  if (!callbackId) {
    msg({ verb: 'console.error', args: ['callbackId is required', e.data] });
    return;
  }

  if (verb === 'module.init') {
    const argMainScriptBlob = args[0];
    const argUseAsyncFile = args[1];
    const argWasmModule = args[2];
    const argRpc = args[3]; // { env, channels } of the rpc workers
    try {
      Module = getWModuleConfig(argMainScriptBlob, argWasmModule);
      if (argRpc) {
        rpcSetChannels(argRpc.channels);
        // ggml-rpc does its I/O in a thread per server: send the channels to the pthread workers, and add one thread per server (the exception to the pool size rule, see README-dev.md)
        const BaseWorker = self.Worker;
        self.Worker = class extends BaseWorker {
          constructor(...a) {
            super(...a);
            this.postMessage({ cmd: 'wllamaRpc', channels: argRpc.channels });
          }
        };
        if (Module.pthreadPoolSize) {
          Module.pthreadPoolSize += argRpc.channels.length;
        }
      }
      Module.preRun = () => {
        if (argUseAsyncFile) {
          Module.ENV['USE_ASYNC_FILE'] = '1';
        }
        Object.assign(Module.ENV, argRpc?.env ?? {});
      };
      Module.onRuntimeInitialized = () => {
        // async call once module is ready
        // init FS
        patchHeapFS();
        // init cwrap
        const pointer = 'number';
        // TODO: note sure why emscripten cannot bind if there is only 1 argument
        wllamaMalloc = callWrapper('wllama_malloc', pointer, [
          'number',
          pointer,
        ]);
        wllamaStart = callWrapper('wllama_start', 'string', [], true);
        wllamaAction = callWrapper(
          'wllama_action',
          pointer,
          ['string', pointer],
          true
        );
        wllamaExit = callWrapper('wllama_exit', 'string', []);
        wllamaDebug = callWrapper('wllama_debug', 'string', []);
        wllamaRpcServe = Module.cwrap(
          'wllama_rpc_serve',
          null,
          ['number', 'number'],
          { async: true }
        );
        msg({ callbackId, result: null });
      };
      wModuleInit();
    } catch (err) {
      handleError(err);
    }
    return;
  }

  if (verb === 'fs.alloc') {
    const argFilename = args[0];
    const argSize = args[1];
    const argAllocBuffer = args[2];
    if (args[3]) {
      opfsFiles[argFilename] = {
        path: args[3],
        size: argSize,
        access: null,
        failed: false,
      };
    }
    try {
      // create blank file
      const emptyBuffer = new ArrayBuffer(0);
      Module['FS_createDataFile'](
        '/models',
        argFilename,
        emptyBuffer,
        true,
        true,
        true
      );
      // alloc data on heap
      const fileId = heapfsAlloc(argFilename, argSize, argAllocBuffer);
      msg({ callbackId, result: { fileId } });
    } catch (err) {
      handleError(err);
    }
    return;
  }

  if (verb === 'fs.write') {
    const argFileId = args[0];
    const argBuffer = args[1];
    const argOffset = args[2];
    try {
      const writtenBytes = heapfsWrite(argFileId, argBuffer, argOffset);
      msg({ callbackId, result: { writtenBytes } });
    } catch (err) {
      handleError(err);
    }
    return;
  }

  // rpc worker: serve the CPU backend to the main wasm, this call never returns
  if (verb === 'rpc.serve') {
    const [port, nThreads] = args;
    msg({ callbackId, result: null });
    wllamaRpcServe(port, nThreads).catch((err) => {
      rpcFailAll();
      handleError(err);
    });
    return;
  }

  if (verb === 'wllama.start') {
    await runWasmCall(callbackId, async () => {
      try {
        const result = await wllamaStart();
        msg({ callbackId, result });
      } catch (err) {
        handleError(err);
      }
    });
    return;
  }

  if (verb === 'wllama.action') {
    await runWasmCall(callbackId, () => runAction(e.data));
    return;
  }

  if (verb === 'wllama.exit') {
    await runWasmCall(callbackId, async () => {
      try {
        const result = await wllamaExit();
        msg({ callbackId, result });
      } catch (err) {
        handleError(err);
      }
    });
    return;
  }

  if (verb === 'wllama.debug') {
    await runWasmCall(callbackId, async () => {
      try {
        const result = await wllamaDebug();
        msg({ callbackId, result });
      } catch (err) {
        handleError(err);
      }
    });
    return;
  }
};
`,_n=`let accessHandle;
let fileHandler;
let writePos = 0;
let abortController = new AbortController();

// keep the first \`offset\` bytes, the next writes go after them
async function openFile(filename, offset = 0) {
  const opfsRoot = await navigator.storage.getDirectory();
  const cacheDir = await opfsRoot.getDirectoryHandle('cache', { create: true });
  fileHandler = await cacheDir.getFileHandle(filename, { create: true });
  accessHandle = await fileHandler.createSyncAccessHandle();
  accessHandle.truncate(offset);
  writePos = offset;
}

async function writeFile(buf) {
  await writeFileAt(buf, writePos);
  writePos += buf.byteLength;
}

async function writeFileAt(buf, pos) {
  let n;
  try {
    n = accessHandle.write(buf, { at: pos });
  } catch (e) {
    // iOS Safari can close the handle in the middle of a download, open a new one and try once more
    if (e?.name !== 'InvalidStateError') throw e;
    accessHandle = await fileHandler.createSyncAccessHandle();
    n = accessHandle.write(buf, { at: pos });
  }
  // Chrome stops a file at 2000MB in an incognito window, the write returns a wrong count instead of throwing
  if (n !== buf.byteLength) {
    throw new DOMException(
      \`Cannot write past \${pos} bytes, the storage is full\`,
      'QuotaExceededError'
    );
  }
}

async function closeFile() {
  accessHandle.flush();
  accessHandle.close();
}

async function writeTextFile(filename, str) {
  await openFile(filename);
  await writeFile(new TextEncoder().encode(str));
  await closeFile();
}

const throttled = (func, delay) => {
  let lastRun = 0;
  return (...args) => {
    const now = Date.now();
    if (now - lastRun > delay) {
      lastRun = now;
      func.apply(null, args);
    }
  };
};

const assertNonNull = (val) => {
  if (val === null || val === undefined) {
    throw new Error('OPFS Worker: Assertion failed');
  }
};

// respond to main thread
const resOK = () => postMessage({ ok: true });
const resProgress = (loaded, total) =>
  postMessage({ progress: { loaded, total } });
const resErr = (err) => postMessage({ err });

onmessage = async (e) => {
  try {
    if (!e.data) return;

    /**
     * @param {Object} e.data
     *
     * Fine-control FS actions:
     * - { action: 'open', filename: 'string', offset: number }
     * - { action: 'write', buf: ArrayBuffer }
     * - { action: 'close' }
     *
     * Simple write API:
     * - { action: 'write-simple', filename: 'string', buf: ArrayBuffer }
     *
     * Download API:
     * - { action: 'download', url: 'string', filename: 'string', options: Object, metadataFileName: 'string' }
     * - { action: 'download-abort' }
     */
    const {
      action,
      filename,
      buf,
      url,
      options,
      metadataFileName,
      metadataAdditional,
    } = e.data;

    if (action === 'open') {
      assertNonNull(filename);
      await openFile(filename, e.data.offset ?? 0);
      return resOK();
    } else if (action === 'write') {
      assertNonNull(buf);
      await writeFile(buf);
      return resOK();
    } else if (action === 'write-at') {
      assertNonNull(buf);
      await writeFileAt(buf, e.data.pos);
      return resOK();
    } else if (action === 'close') {
      await closeFile();
      return resOK();
    } else if (action === 'write-simple') {
      assertNonNull(filename);
      assertNonNull(buf);
      await openFile(filename);
      await writeFile(buf);
      await closeFile();
      return resOK();
    } else if (action === 'download') {
      assertNonNull(url);
      assertNonNull(filename);
      assertNonNull(metadataFileName);
      assertNonNull(options);
      assertNonNull(options.aborted);
      abortController = new AbortController();
      if (options.aborted) abortController.abort();
      const response = await fetch(url, {
        ...options,
        signal: abortController.signal,
      });
      const contentLength = response.headers.get('content-length');
      const etag = (response.headers.get('etag') || '').replace(
        /[^A-Za-z0-9]/g,
        ''
      );
      const total = parseInt(contentLength, 10);
      const reader = response.body.getReader();
      await openFile(filename);
      let loaded = 0;
      const throttledProgress = throttled(resProgress, 100);
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        loaded += value.byteLength;
        await writeFile(value);
        throttledProgress(loaded, total);
      }
      resProgress(total, total); // 100% done
      await closeFile();
      // make sure this is in-sync with CacheEntryMetadata
      await writeTextFile(
        metadataFileName,
        JSON.stringify({
          originalURL: url,
          originalSize: total,
          etag,
          ...metadataAdditional,
        })
      );
      return resOK();
    } else if (action === 'download-abort') {
      if (abortController) {
        abortController.abort();
      }
      return;
    }

    throw new Error('OPFS Worker: Invalid action', e.data);
  } catch (err) {
    return resErr(err);
  }
};
`,yn=`// Firefox resolves WebGPU promises (onSubmittedWorkDone, mapAsync) only on a 100 ms timer: https://bugzilla.mozilla.org/show_bug.cgi?id=1870699
// A read back of a WebGPU canvas makes Firefox poll the device at once, and the poll also resolves our pending promises.
// So after each wait starts, we draw a 1x1 WebGPU canvas into a 2D canvas. See "Patches" in README-dev.md
(() => {
  if (
    typeof GPUAdapter === 'undefined' ||
    !/Firefox\\//.test(navigator.userAgent)
  ) {
    return;
  }

  let device = null;
  let gpuCanvas = null;
  let gpuCtx = null;
  let ctx2d = null;

  const requestDevice = GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice = async function (...args) {
    device = await requestDevice.apply(this, args);
    return device;
  };

  const poll = () => {
    if (!device) {
      return;
    }
    try {
      if (!gpuCanvas) {
        gpuCanvas = new OffscreenCanvas(1, 1);
        gpuCtx = gpuCanvas.getContext('webgpu');
        gpuCtx.configure({
          device,
          format: navigator.gpu.getPreferredCanvasFormat(),
          alphaMode: 'opaque',
        });
        ctx2d = new OffscreenCanvas(1, 1).getContext('2d');
      }
      // without new work on the canvas, Firefox gives the last frame and does not poll
      const encoder = device.createCommandEncoder();
      encoder
        .beginRenderPass({
          colorAttachments: [
            {
              view: gpuCtx.getCurrentTexture().createView(),
              loadOp: 'clear',
              storeOp: 'store',
            },
          ],
        })
        .end();
      device.queue.submit([encoder.finish()]);
      ctx2d.drawImage(gpuCanvas, 0, 0);
    } catch (e) {
      // stop polling, the waits use the 100 ms timer again
      console.warn('wllama: WebGPU poll patch disabled:', e);
      device = null;
    }
  };

  const onSubmittedWorkDone = GPUQueue.prototype.onSubmittedWorkDone;
  GPUQueue.prototype.onSubmittedWorkDone = function (...args) {
    const promise = onSubmittedWorkDone.apply(this, args);
    poll();
    return promise;
  };

  const mapAsync = GPUBuffer.prototype.mapAsync;
  GPUBuffer.prototype.mapAsync = function (...args) {
    const promise = mapAsync.apply(this, args);
    poll();
    return promise;
  };
})();
`,Ve=`// transport for ggml-rpc between wasm instances, see cpp/wllama-rpc-transport.cpp
// this code runs in the main worker and in the pthread workers: on the client, ggml-rpc does its I/O in its own thread

// a channel links the client wasm to one server wasm, see cpp/wllama-rpc-transport.cpp
// int32 header: connection id, closed connection id, head and tail of the client->server and server->client rings,
// accepted connection id, and a flag set when the server is gone
const RPC_CONN = 0;
const RPC_CLOSED = 1;
const RPC_RING_IDX = [2, 3, 4, 5];
const RPC_ACCEPTED = 6;
const RPC_FAILED = 7;
const RPC_HEADER_BYTES = 64;
const RPC_WAIT_MS = 100;
const rpcChannels = {}; // port -> channel

// main worker: Module.wasmMemory; pthread worker: the emscripten global wasmMemory
const rpcHeapU8 = () =>
  new Uint8Array(
    (typeof wasmMemory !== 'undefined' ? wasmMemory : Module.wasmMemory).buffer
  );

const rpcSetChannels = (channels) => {
  for (const { port, sab, role } of channels) {
    const cap = (sab.byteLength - RPC_HEADER_BYTES) / 2; // power of 2
    const c2s = {
      head: 2,
      tail: 3,
      data: new Uint8Array(sab, RPC_HEADER_BYTES, cap),
    };
    const s2c = {
      head: 4,
      tail: 5,
      data: new Uint8Array(sab, RPC_HEADER_BYTES + cap, cap),
    };
    rpcChannels[port] = {
      hdr: new Int32Array(sab, 0, RPC_HEADER_BYTES / 4),
      cap,
      tx: role === 'client' ? c2s : s2c,
      rx: role === 'client' ? s2c : c2s,
      served: 0,
    };
  }
};

const rpcIsOpen = (ch, conn) =>
  Atomics.load(ch.hdr, RPC_CONN) === conn &&
  Atomics.load(ch.hdr, RPC_CLOSED) !== conn &&
  Atomics.load(ch.hdr, RPC_FAILED) === 0;

const rpcWakeAll = (hdr) => {
  for (const i of [RPC_CONN, ...RPC_RING_IDX, RPC_ACCEPTED]) {
    Atomics.notify(hdr, i);
  }
};

const _wllama_rpc_has = (port) => (rpcChannels[port] ? 1 : 0);

// server: wait for the next connection from the client
// the previous connection is done here, so the rings are reset here and not by the client:
// otherwise the server could still read the new connection's data for the previous one
const _wllama_rpc_accept = (port) => {
  const ch = rpcChannels[port];
  if (!ch) return 0;
  while (true) {
    const conn = Atomics.load(ch.hdr, RPC_CONN);
    if (conn > ch.served) {
      ch.served = conn;
      for (const i of RPC_RING_IDX) Atomics.store(ch.hdr, i, 0);
      Atomics.store(ch.hdr, RPC_ACCEPTED, conn);
      Atomics.notify(ch.hdr, RPC_ACCEPTED);
      return conn;
    }
    Atomics.wait(ch.hdr, RPC_CONN, conn, RPC_WAIT_MS);
  }
};

// client: start a new connection, and wait for the server to accept it (it resets the rings)
const _wllama_rpc_connect = (port) => {
  const ch = rpcChannels[port];
  if (!ch) return 0;
  const conn = Atomics.add(ch.hdr, RPC_CONN, 1) + 1;
  // the server can be waiting for data of the previous connection
  rpcWakeAll(ch.hdr);
  while (true) {
    if (Atomics.load(ch.hdr, RPC_FAILED) !== 0) return 0;
    const accepted = Atomics.load(ch.hdr, RPC_ACCEPTED);
    // a newer connection was accepted: this one is already closed
    if (accepted >= conn) return accepted === conn ? conn : 0;
    Atomics.wait(ch.hdr, RPC_ACCEPTED, accepted, RPC_WAIT_MS);
  }
};

// head and tail count bytes and wrap at 2^31, (head - tail) | 0 is still the used size
const _wllama_rpc_send = (port, conn, ptr, size) => {
  const ch = rpcChannels[port];
  const { hdr, cap, tx } = ch;
  let done = 0;
  while (done < size) {
    if (!rpcIsOpen(ch, conn)) return 0;
    const head = Atomics.load(hdr, tx.head);
    const tail = Atomics.load(hdr, tx.tail);
    const free = cap - ((head - tail) | 0);
    if (free === 0) {
      Atomics.wait(hdr, tx.tail, tail, RPC_WAIT_MS);
      continue;
    }
    const pos = head & (cap - 1);
    const n = Math.min(free, size - done, cap - pos);
    tx.data.set(rpcHeapU8().subarray(ptr + done, ptr + done + n), pos);
    Atomics.store(hdr, tx.head, (head + n) | 0);
    Atomics.notify(hdr, tx.head);
    done += n;
  }
  return 1;
};

const _wllama_rpc_recv = (port, conn, ptr, size) => {
  const ch = rpcChannels[port];
  const { hdr, cap, rx } = ch;
  let done = 0;
  while (done < size) {
    const head = Atomics.load(hdr, rx.head);
    const tail = Atomics.load(hdr, rx.tail);
    const used = (head - tail) | 0;
    if (used === 0) {
      if (!rpcIsOpen(ch, conn)) return 0;
      Atomics.wait(hdr, rx.head, head, RPC_WAIT_MS);
      continue;
    }
    const pos = tail & (cap - 1);
    const n = Math.min(used, size - done, cap - pos);
    rpcHeapU8().set(rx.data.subarray(pos, pos + n), ptr + done);
    Atomics.store(hdr, rx.tail, (tail + n) | 0);
    Atomics.notify(hdr, rx.tail);
    done += n;
  }
  return 1;
};

const _wllama_rpc_close = (port, conn) => {
  const ch = rpcChannels[port];
  if (!ch) return;
  Atomics.store(ch.hdr, RPC_CLOSED, conn);
  rpcWakeAll(ch.hdr);
};

// server: the wasm failed, so the client fails its pending and next calls instead of waiting forever
const rpcFailAll = () => {
  for (const ch of Object.values(rpcChannels)) {
    Atomics.store(ch.hdr, RPC_FAILED, 1);
    rpcWakeAll(ch.hdr);
  }
};

// pthread workers get the channels as their first message, see the Worker wrapper in llama-cpp.js
self.addEventListener('message', (e) => {
  if (e.data?.cmd === 'wllamaRpc') {
    rpcSetChannels(e.data.channels);
    e.stopImmediatePropagation();
  }
});
`,bt=new WeakMap,wn=t=>bt.get(t),bn=class{isSupported(){var t;return typeof navigator<"u"&&"storage"in navigator&&!!((t=navigator.storage)!=null&&t.getDirectory)}read(t){return d(this,null,function*(){try{let n=yield(yield(yield ne()).getFileHandle(t)).getFile();return bt.set(n,[vt,t]),n}catch{return null}})}write(t,e,r,n=0){return d(this,null,function*(){let s=yield Je(t,n),a=e.getReader();try{for(;;){let{done:o,value:i}=yield a.read();if(o)break;yield s.write(i)}}finally{yield s.close()}})}canWriteAt(){return!0}openWriter(t,e){return d(this,null,function*(){let r=yield Je(t,e),n=Promise.resolve(),s=a=>n=n.then(a,a);return{write:(a,o)=>s(()=>r.writeAt(a,o)),close:()=>s(()=>r.close())}})}getSize(t){return d(this,null,function*(){try{return(yield(yield(yield ne()).getFileHandle(t)).getFile()).size}catch{return-1}})}list(){return d(this,null,function*(){let t=yield ne(),e=[];try{for(var r=at(t.entries()),n,s,a;n=!(s=yield r.next()).done;n=!1){let[o,i]=s.value;if(i.kind==="file"){let l=yield i.getFile();e.push({key:o,size:l.size})}}}catch(o){a=[o]}finally{try{n&&(s=r.return)&&(yield s.call(r))}finally{if(a)throw a[0]}}return e})}delete(t){return d(this,null,function*(){try{yield(yield ne()).removeEntry(t)}catch(e){if(e?.name!=="NotFoundError")throw e}})}},vt="cache";function ne(){return d(this,null,function*(){return(yield navigator.storage.getDirectory()).getDirectoryHandle(vt,{create:!0})})}function Je(t,e){return d(this,null,function*(){let r=wt(_n),n,s;r.onmessage=o=>{o.data.ok?n(null):o.data.err&&s(o.data.err)},r.onerror=o=>{var i;return s?.((i=o.message)!=null?i:o)};let a=o=>new Promise((i,l)=>{n=i,s=l,r.postMessage(o,yt()?void 0:{transfer:"buf"in o&&o.buf?[o.buf.buffer]:[]})});return yield a({action:"open",filename:t,offset:e}),{write:o=>a({action:"write",buf:o}),writeAt:(o,i)=>a({action:"write-at",buf:i,pos:o}),close:()=>d(this,null,function*(){yield a({action:"close"}),r.terminate()})}})}var vn="fs.read_req",Ye="wllama_js",kn=`
if (!WebAssembly.Suspending) {
  // JSPI not available - stubs that keep the import/export tables valid.
  // Suspending wraps imports: identity is fine since async imports won't be called.
  WebAssembly.Suspending = function (fn) {
    // console.log(fn.toString());
    return fn;
  };
  // promising wraps exports: must return a Promise so ccall's ret.then() works.
  WebAssembly.promising = function (fn) {
    return function (...args) {
      try {
        return Promise.resolve(fn(...args));
      } catch (e) {
        return Promise.reject(e);
      }
    };
  };
}
`,pe=class{constructor(t,e,r,n){p(this,"resources"),p(this,"logger"),p(this,"suppressNativeLog"),p(this,"taskQueue",[]),p(this,"taskId",1),p(this,"resultQueue",[]),p(this,"busy",!1),p(this,"exited",!1),p(this,"exitCtrl",new AbortController),p(this,"worker"),p(this,"multiThread"),p(this,"nbThread"),p(this,"useAsyncFile"),p(this,"fileBlobs",new Map),this.resources=t,this.nbThread=e,this.multiThread=e>0,this.logger=n,this.suppressNativeLog=r,this.useAsyncFile=se(t.compat)}compileWasm(){return d(this,null,function*(){let t=this.resources.wasmPath,e=()=>fetch(t,{credentials:"same-origin",signal:this.exitCtrl.signal});if(typeof WebAssembly.compileStreaming=="function")try{return yield WebAssembly.compileStreaming(e())}catch(n){this.throwIfExited(),this.logger.warn(`wasm streaming compile failed: ${n}; falling back to ArrayBuffer instantiation`)}let r=yield e();if(!r.ok)throw new Error(`Failed to fetch wasm from ${t}`);return yield WebAssembly.compile(yield r.arrayBuffer())})}getModuleCode(t){return d(this,null,function*(){let e;if(this.resources.jsPath)if(this.resources.jsPath.code)e=this.resources.jsPath.code;else if(ie(this.resources.jsPath)){let r=yield fetch(this.resources.jsPath,{signal:this.exitCtrl.signal});if(!r.ok)throw new Error(`Failed to fetch worker code from ${this.resources.jsPath}`);e=yield r.text()}else throw new Error("No JS code provided for worker");else return this.getEmbeddedModuleCode(t);return e.includes("var Module")?e:(this.logger.warn('The worker JS has no emscripten code, using the JS embedded in the wasm file. The "worker" option of setCompat() is no longer needed.'),this.getEmbeddedModuleCode(t))})}getEmbeddedModuleCode(t){let e=WebAssembly.Module.customSections(t,Ye);if(e.length===0)throw new Error(`The wasm file "${this.resources.wasmPath}" does not contain the JS code ("${Ye}" section). Make sure the wasm file comes from the same version of wllama.`);return new TextDecoder().decode(e[0])}throwIfExited(){if(this.exited)throw new w("The model was unloaded","model_not_loaded")}moduleInit(t,e){return d(this,null,function*(){let r,n;try{r=yield this.compileWasm(),n=kn+(yield this.getModuleCode(r))}catch(c){throw this.throwIfExited(),c}this.throwIfExited(),this.resources.noWebGPU&&(n='try{Object.defineProperty(WorkerNavigator.prototype,"gpu",{get:()=>({requestAdapter:async()=>null})});}catch(e){}'+n);let s=n.replace("var Module","var ___Module"),a={pathConfig:{"wllama.wasm":this.resources.wasmPath},nbThread:this.nbThread,compat:this.resources.compat},o=[`const RUN_OPTIONS = ${JSON.stringify(a)};`,yn,`function wModuleInit() { ${s}; return Module; }`,Ve,gn].join(`;

`);this.worker=wt(o),this.worker.onmessage=this.onRecvMsg.bind(this),this.worker.onerror=this.logger.error;let i=yield this.pushTask({verb:"module.init",args:[new Blob([Ve,`;
`,n],{type:"text/javascript"}),this.useAsyncFile,r,e],callbackId:this.taskId++}),l=[];for(let c of t){let u=!this.useAsyncFile,h=yield this.fileAlloc(c.name,c.blob.size,u,this.useAsyncFile?wn(c.blob):void 0);l.push(M({id:h},c)),this.useAsyncFile&&this.fileBlobs.set(c.name,c.blob)}return this.useAsyncFile||(yield Promise.all(l.map(c=>this.fileWrite(c.id,c.blob)))),i})}wllamaStart(){return d(this,null,function*(){let t=yield this.pushTask({verb:"wllama.start",args:[],callbackId:this.taskId++});return this.parseResult(t)})}wllamaAction(t,e){return d(this,null,function*(){let r=sn(e),n=yield this.pushTask({verb:"wllama.action",args:[t,r],callbackId:this.taskId++}),s=rn(n);if(s._name==="erro_evt")throw new w(s.message,"inference_error");return s})}wllamaExit(){return d(this,null,function*(){this.worker&&this.worker.terminate(),this.exited=!0,this.exitCtrl.abort(),this.rejectAll(new w("The model was unloaded","model_not_loaded"))})}rpcServe(t,e){return d(this,null,function*(){yield this.pushTask({verb:"rpc.serve",args:[t,e],callbackId:this.taskId++})})}wllamaDebug(){return d(this,null,function*(){let t=yield this.pushTask({verb:"wllama.debug",args:[],callbackId:this.taskId++});return JSON.parse(t)})}fileAlloc(t,e,r,n){return d(this,null,function*(){return(yield this.pushTask({verb:"fs.alloc",args:[t,e,r,n],callbackId:this.taskId++})).fileId})}fileWrite(t,e){return d(this,null,function*(){let r=e.stream().getReader(),n=0;for(;;){let{done:s,value:a}=yield r.read();if(s)break;let o=a.byteLength;yield this.pushTask({verb:"fs.write",args:[t,a,n],callbackId:this.taskId++},[a.buffer]),n+=o}})}fileReadResponse(t,e,r){return d(this,null,function*(){var n;try{let s=this.fileBlobs.get(t);if(!s)throw new Error(`blob not found for name="${t}"`);let o=yield s.slice(e,e+r).arrayBuffer();this.worker.postMessage({verb:"fs.read_res",args:[o]},{transfer:[o]})}catch(s){this.logger.error("fileReadResponse failed, terminating worker:",s),(n=this.worker)==null||n.terminate(),this.worker=void 0,this.abort(`File read failed: ${s}`,s.stack||"")}})}parseResult(t){let e=JSON.parse(t);if(e&&e.error)throw new nt("Unknown error, please see console.log","");return e}pushTask(t,e){return new Promise((r,n)=>{if(this.exited){n(new w("The model was unloaded","model_not_loaded"));return}this.taskQueue.push({resolve:r,reject:n,param:t,buffers:e}),this.runTaskLoop()})}runTaskLoop(){return d(this,null,function*(){var t;if(!this.busy){for(this.busy=!0;;){let e=this.taskQueue.shift();if(!e)break;this.resultQueue.push(e),this.worker.postMessage(e.param,yt()?void 0:{transfer:(t=e.buffers)!=null?t:[]})}this.busy=!1}})}onRecvMsg(t){if(!t.data)return;let{verb:e,args:r}=t.data;if(e&&e.startsWith("console.")){if(this.suppressNativeLog)return;e.endsWith("debug")&&this.logger.debug(...r),e.endsWith("log")&&this.logger.log(...r),e.endsWith("warn")&&this.logger.warn(...r),e.endsWith("error")&&this.logger.error(...r);return}else if(e==="signal.abort"){let[o,i,l,c]=r;c&&this.logger.error(c);let u="",h=String(i).replace("Build with -sASSERTIONS for more info.","");o==="abort"?(h=`(ABORT) ${h}`,u=l.replace(/\|/g,`
`)):o==="exception"&&(u=l),this.logger.error(`Stack trace (${o}):
`+u),this.abort(h,u);return}if(e===vn){let[o,i,l]=r;this.fileReadResponse(o,i,l).catch(()=>{});return}let{callbackId:n,result:s,err:a}=t.data;if(n){let o=this.resultQueue.findIndex(i=>i.param.callbackId===n);if(o!==-1){let i=this.resultQueue.splice(o,1)[0];a?i.reject(a):i.resolve(s)}else this.logger.error(`Cannot find waiting task with callbackId = ${n}`)}}abort(t,e){this.rejectAll(new nt(t.length==0?"(unknown error)":t,e))}rejectAll(t){for(;this.resultQueue.length>0;){let e=this.resultQueue.pop();if(!e)break;e.reject(t)}for(;this.taskQueue.length>0;){let e=this.taskQueue.pop();if(!e)break;e.reject(t)}}},Ae="https://huggingface.co",xn=["Q4_K_M","Q8_0"];function An(t,e){return d(this,null,function*(){var r;let n=`${Ae}/api/models/${t}/tree/main?recursive=true`,s={Accept:"application/json"};e&&(s.Authorization=`Bearer ${e}`);let a=yield fetch(n,{headers:s});if(!a.ok){let o=a.statusText;try{o=(r=(yield a.json()).error)!=null?r:o}catch{}throw new Error(`HF API error (${a.status}): ${o}`)}return a.json()})}function ge(t,e){let r=e.match(/^(.+)-(\d{5})-of-(\d{5})\.gguf$/i);if(!r)return e;let n=`${r[1]}-00001-of-${r[3]}.gguf`;return t.some(s=>s.path===n)?n:e}function Ke(t,e,r){let n=t.filter(s=>{if(s.type!=="file"||!s.path.toLowerCase().endsWith(".gguf"))return!1;let a=s.path.toLowerCase().includes("mmproj");return r?a:!a});if(n.length===0)return null;if(e){let s=e.toUpperCase(),a=n.find(o=>o.path.toUpperCase().includes(s));return a?ge(n,a.path):null}for(let s of xn){let a=n.find(o=>o.path.toUpperCase().includes(s));if(a)return ge(n,a.path)}return ge(n,n[0].path)}function Mn(t){return d(this,null,function*(){let{repo:e,file:r,quant:n,mmprojFile:s,mmprojQuant:a,hfToken:o}=t,i=yield An(e,o),l=r??Ke(i,n,!1);if(!l)throw new Error(`No GGUF file found in repo "${e}"`);let c={url:`${Ae}/${e}/resolve/main/${l}`};if(s||a!==void 0){let u=s??Ke(i,a,!0);u&&(c.mmprojUrl=`${Ae}/${e}/resolve/main/${u}`)}if(o){let u=new URLSearchParams({token:o});c.url+=`?${u}`,c.mmprojUrl&&(c.mmprojUrl+=`?${u}`)}return c})}function En(t,e){return d(this,null,function*(){if(!t.includes("/resolve/"))return;let r=t.replace("/resolve/","/raw/");try{let s=(yield fetch(r,{headers:e}).then(a=>a.text())).match(/^oid sha256:([0-9a-f]{64})$/m);return s?s[1]:void 0}catch{return}})}function _e(t){return{algorithm:"SHA-256",value:t}}var Nn=class{isSupported(){var t;return typeof navigator<"u"&&typeof((t=navigator.crossOriginStorage)==null?void 0:t.getFileHandle)=="function"}read(t){return d(this,null,function*(){try{return(yield navigator.crossOriginStorage.getFileHandle(_e(t))).getFile()}catch{return null}})}write(t,e){return d(this,null,function*(){let n=yield(yield navigator.crossOriginStorage.getFileHandle(_e(t),{create:!0,origins:"*"})).createWritable(),s=e.getReader();try{for(;;){let{done:a,value:o}=yield s.read();if(a)break;yield n.write(o)}}finally{yield n.close()}})}getSize(t){return d(this,null,function*(){try{return(yield(yield navigator.crossOriginStorage.getFileHandle(_e(t))).getFile()).size}catch{return-1}})}list(){return d(this,null,function*(){throw new Error("not implemented")})}delete(t){return d(this,null,function*(){throw new Error("not implemented")})}},Sn=class{constructor(){p(this,"cos",new Nn),p(this,"priv",new bn)}isSupported(){return this.priv.isSupported()}read(t,e){return d(this,null,function*(){if(e?.sha256&&this.cos.isSupported()){let r=yield this.cos.read(e.sha256);if(r)return r}return this.priv.read(t)})}write(t,e,r,n=0){return d(this,null,function*(){if(r?.sha256&&this.cos.isSupported()){if(n>0)throw new Error("COS backend cannot write at an offset");yield this.cos.write(r.sha256,e)}else yield this.priv.write(t,e,void 0,n)})}canWriteAt(t){return!(t?.sha256&&this.cos.isSupported())}openWriter(t,e,r){if(!this.canWriteAt(r))throw new Error("COS backend cannot write at an offset");return this.priv.openWriter(t,e)}getSize(t,e){return d(this,null,function*(){if(e?.sha256&&this.cos.isSupported()){let r=yield this.cos.getSize(e.sha256);if(r!==-1)return r}return this.priv.getSize(t)})}list(){return d(this,null,function*(){return this.priv.list()})}delete(t){return d(this,null,function*(){return this.priv.delete(t)})}},H="__metadata__",X="__partial__",Rn=5,Cn=4,ye={partsMinSize:64*1024*1024,partSize:32*1024*1024,savePrefixEvery:256*1024*1024},Tn="polyfill_for_older_version";function we(t){if(t&&t.sha256)return{sha256:t.sha256}}var In=class{constructor(t=[new Sn]){p(this,"sb");for(let e of t)if(e.isSupported()){this.sb=e;return}throw new Error("No supported storage backend found")}getNameFromURL(t){return d(this,null,function*(){return ve(t,"")})}write(t,e,r){return d(this,null,function*(){yield this.sb.write(t,e),yield this.writeMetadata(t,r)})}download(t){return d(this,arguments,function*(e,r={}){var n,s,a,o,i,l,c,u,h,y,m,f,g,v,_,b;let S=yield ve(e,""),P=yield En(e,(n=r.headers)!=null?n:{}),F=P?{sha256:P}:void 0,G=(o=(a=(s=this.sb).canWriteAt)==null?void 0:a.call(s,F))!=null?o:!1,N=0,j="",$=yield this.sb.getSize(S,F);if($!==-1){let R=yield this.readMetadata(S);if(R?.originalURL===e&&R.originalSize===$){let O=M(M({},R),(i=r.metadataAdditional)!=null?i:{});JSON.stringify(O)!==JSON.stringify(R)&&(yield this.writeMetadata(S,O));return}let x=R?null:yield this.readMetadata(`${X}${S}`),J=Math.min((l=x?.contiguous)!=null?l:$,$);if(G&&x?.originalURL===e&&et(x.etag)&&J<x.originalSize)N=J,j=x.etag;else{let O=yield fetch(e,M({method:"HEAD"},r.headers?{headers:r.headers}:{})),W=parseInt((c=O.headers.get("content-length"))!=null?c:"0",10),te=Ze(O.headers.get("etag")),de=x?.contiguous===void 0||x.contiguous===W;if(W>0&&W===$&&de){yield this.writeMetadata(S,M({originalURL:e,originalSize:W,etag:te,sha256:P},(u=r.metadataAdditional)!=null?u:{}));return}yield this.sb.delete(S),yield this.sb.delete(`${H}${S}`)}}let q=(h=r.retries)!=null?h:Rn,B=r.progressCallback,I=0,A=0,C=0,z=N,L=N>0,U=N,E=G,k=Xe(r.headers);for(;;){let R=!1;try{let x=yield fetch(e,M({headers:M(M({},k),N>0||E?{Range:`bytes=${N}-`}:{})},r.signal?{signal:r.signal}:{}));if(x.status===416&&N>0){N=0,L=!1;continue}if(!x.ok||!x.body)throw new Qe(`Failed to fetch ${e}: HTTP ${x.status}`);let J=(y=x.headers.get("etag"))!=null?y:"",O=be(x);if(N>0){if(!(x.status===206&&J===j&&O?.start===N)&&(N=0,L=!1,x.status===206)){yield x.body.cancel();continue}}else if(x.status===206&&!O){if(yield x.body.cancel(),!E)throw new Error(`A partial response that cannot be checked: ${e}`);E=!1;continue}else if(x.status===206&&O&&O.start!==0)throw yield x.body.cancel(),new Error(`Wrong range from the server: ${e}`);j=J,I=x.status===206?(m=O?.total)!=null?m:0:parseInt((f=x.headers.get("content-length"))!=null?f:"0",10),L=G&&et(j)&&I>0,L&&N===0&&(yield this.sb.delete(S),yield this.writeMetadata(`${X}${S}`,{originalURL:e,originalSize:I,etag:j})),A=N;let W=(g=r.connections)!=null?g:Cn;if(L&&x.status===206&&W>1&&I-N>=ye.partsMinSize&&this.sb.openWriter){let Y=0;if(yield this.downloadParts({url:e,fileKey:S,hint:F,response:x,offset:N,total:I,etag:j,connections:W,options:r,onBytes:K=>{A+=K;let Q=Date.now();B&&Q-Y>100&&(Y=Q,B({loaded:A,total:I}))},onPrefix:K=>U=K}),B?.({loaded:A,total:I}),A<I)throw new Error(`Incomplete download: ${A} of ${I} bytes`);break}let te=0,de=new TransformStream({transform(Y,K){if(A+=Y.byteLength,B){let Q=Date.now();Q-te>100&&(te=Q,B({loaded:A,total:I}))}K.enqueue(Y)},flush(){B?.({loaded:A,total:I||A})}});if(R=!0,yield this.sb.write(S,x.body.pipeThrough(de),F,N),I>0&&A<I)throw new Error(`Incomplete download: ${A} of ${I} bytes`);break}catch(x){if(x instanceof Qe||((v=r.signal)==null?void 0:v.aborted)||x?.name==="QuotaExceededError"||x?.name==="NoModificationAllowedError")throw x;let O=L?yield this.sb.getSize(S,F):0,W=Math.min(O,R?A:U);if(U=W,W>z?(C=0,z=W):C++,q===0||C>q)throw x;N=Math.max(W,0),C>0&&(yield on(1e3*Dt(2,C-1)),(_=r.signal)==null||_.throwIfAborted())}}let T=M({originalURL:e,originalSize:I||A,etag:Ze(j)},(b=r.metadataAdditional)!=null?b:{});P&&(T.sha256=P),yield this.writeMetadata(S,T),yield this.sb.delete(`${H}${X}${S}`)})}downloadParts(t){return d(this,null,function*(){var e,r,n,s;let{url:a,fileKey:o,offset:i,total:l,etag:c}=t,u=ye.partSize,h=Math.ceil((l-i)/u),y=A=>[i+A*u,Math.min(l,i+(A+1)*u)],m=Promise.resolve(),f=A=>m=m.then(()=>this.writeMetadata(`${X}${o}`,{originalURL:a,originalSize:l,etag:c,contiguous:A}));yield f(i),t.onPrefix(i);let g=yield this.sb.openWriter(o,i,t.hint),v=new AbortController,_=()=>v.abort();(e=t.options.signal)==null||e.addEventListener("abort",_);let b=new Array(h).fill(!1),S=0,P=i,F=A=>d(this,null,function*(){for(b[A]=!0;S<h&&b[S];)S++;let C=Math.min(l,i+S*u);t.onPrefix(C),C-P>=ye.savePrefixEvery&&(P=C,yield f(C))}),G=(A,C,z)=>d(this,null,function*(){let L=A.getReader(),U=()=>L.cancel().catch(()=>{});v.signal.addEventListener("abort",U);let E=C;try{for(;E<z;){let{done:k,value:T}=yield L.read();if(k&&v.signal.aborted)throw new DOMException("Aborted","AbortError");if(k)throw new Error(`Incomplete part: ${E} of ${z} bytes`);let R=Math.min(T.byteLength,z-E);yield g.write(E,T.subarray(0,R)),E+=R,t.onBytes(R)}}finally{v.signal.removeEventListener("abort",U),L.cancel().catch(()=>{})}}),N=1,j=()=>d(this,null,function*(){for(var A,C,z,L;N<h;){let U=N++,[E,k]=y(U),T=yield fetch(a,{headers:D(M({},Xe(t.options.headers)),{Range:`bytes=${E}-${k-1}`}),signal:v.signal});if(T.status!==206||!T.body||((A=T.headers.get("etag"))!=null?A:"")!==c||((C=be(T))==null?void 0:C.start)!==E||((z=be(T))==null?void 0:z.total)!==l)throw(L=T.body)==null||L.cancel().catch(()=>{}),new Error(`The file changed on the server or the range is not supported: ${a}`);yield G(T.body,E,k),yield F(U)}}),q=[d(this,null,function*(){yield G(t.response.body,...y(0)),yield F(0),yield j()}),...Array.from({length:t.connections-1},j)].map(A=>A.catch(C=>{throw v.abort(),C})),B=yield Promise.allSettled(q);(r=t.options.signal)==null||r.removeEventListener("abort",_),yield g.close();let I=B.flatMap(A=>A.status==="rejected"?[A.reason]:[]);if(I.length>0)throw(n=t.options.signal)!=null&&n.aborted?t.options.signal.reason:(s=I.find(A=>A?.name!=="AbortError"))!=null?s:I[0]})}open(t){return d(this,null,function*(){let e=we(yield this.getMetadata(t)),r=yield this.sb.read(t,e);if(r)return r;let n=yield ve(t,""),s=we(yield this.getMetadata(n));return this.sb.read(n,s)})}getSize(t){return d(this,null,function*(){let e=we(yield this.getMetadata(t));return this.sb.getSize(t,e)})}getMetadata(t){return d(this,null,function*(){let e=yield this.readMetadata(t);if(e)return e;let r=yield this.sb.getSize(t);return r>0?{etag:Tn,originalSize:r,originalURL:""}:null})}readMetadata(t){return d(this,null,function*(){let e=yield this.sb.read(`${H}${t}`);if(!e)return null;try{return yield new Response(e).json()}catch{return null}})}list(){return d(this,null,function*(){let t=yield this.sb.list(),e={};for(let{key:n}of t)if(n.startsWith(H)){let s=yield this.sb.read(n);if(s){let a=yield new Response(s).json().catch(()=>null);e[n.slice(H.length)]=a}}let r=[];for(let{key:n,size:s}of t)n.startsWith(H)||r.push({name:n,size:s,metadata:e[n]||{originalSize:s,originalURL:"",etag:""}});return r})}clear(){return d(this,null,function*(){yield this.deleteMany(()=>!0)})}delete(t){return d(this,null,function*(){let e=yield this.getNameFromURL(t);yield this.deleteMany(r=>r.name===t||r.name===e)})}deleteMany(t){return d(this,null,function*(){let e=yield this.list();for(let r of e)t(r)&&(yield this.sb.delete(r.name),yield this.sb.delete(`${H}${r.name}`),yield this.sb.delete(`${H}${X}${r.name}`))})}writeMetadata(t,e){return d(this,null,function*(){let r=new Blob([JSON.stringify(e)],{type:"text/plain"});yield this.sb.write(`${H}${t}`,r.stream())})}},kt=In,Qe=class extends Error{};function Xe(t){return Object.fromEntries(Object.entries(t??{}).filter(([e])=>e.toLowerCase()!=="range"))}function Ze(t){return(t||"").replace(/[^A-Za-z0-9]/g,"")}function et(t){return!!t&&!t.startsWith("W/")}function be(t){var e;let r=/^bytes (\d+)-\d+\/(\d+|\*)$/.exec((e=t.headers.get("content-range"))!=null?e:"");return r?{start:parseInt(r[1],10),total:r[2]==="*"?0:parseInt(r[2],10)}:null}function ve(t,e){return d(this,null,function*(){let r=yield crypto.subtle.digest("SHA-1",new TextEncoder().encode(t)),s=Array.from(new Uint8Array(r)).map(a=>a.toString(16).padStart(2,"0")).join("");return`${e}${s}_${t.split("/").pop()}`})}var Un=3;var Me=class{constructor(t,e,r,n,s={}){p(this,"modelManager"),p(this,"url"),p(this,"mmprojUrl"),p(this,"draftUrl"),p(this,"loraUrls"),p(this,"size"),p(this,"files");var a;this.modelManager=t,this.url=e,this.mmprojUrl=r,this.draftUrl=s.draftUrl,this.loraUrls=(a=s.loraUrls)!=null?a:[],n?(this.files=this.getAllFiles(n),this.size=fe(this.files.map(o=>o.metadata.originalSize))):(this.files=[],this.size=0)}open(){return d(this,null,function*(){if(this.size===-1)throw new w("Model is deleted from the cache; Call ModelManager.downloadModel to re-download the model","load_error");let t=[];for(let e of this.files){let r=yield this.modelManager.cacheManager.open(e.name);if(!r)throw new Error(`Failed to open file ${e.name}; Hint: the model may be invalid, please refresh it`);t.push(r)}return t})}validate(){let t=this.getAllUrls().length;if(this.size===-1)return"deleted";if(this.size<16||this.files.length!==t)return"invalid";for(let e of this.files)if(!e.metadata||e.metadata.originalSize!==e.size)return"invalid";return"valid"}refresh(){return d(this,arguments,function*(t={}){var e;let r=this.getAllUrls(),n=r.map((c,u)=>({url:c,index:u}));this.modelManager.logger.debug("Downloading model files:",r);let s=(e=this.modelManager.params.parallelDownloads)!=null?e:Un,a=yield this.getTotalDownloadSize(r),o=[],i=()=>d(this,null,function*(){for(;n.length>0;){let c=n.shift();if(!c)break;yield this.modelManager.cacheManager.download(c.url,D(M({},t),{metadataAdditional:{originalURL:c.url,mmprojURL:this.mmprojUrl,draftURL:this.draftUrl,loraURLs:this.loraUrls.length?this.loraUrls:void 0},progressCallback:({loaded:u})=>{var h;o[c.index]=u,(h=t.progressCallback)==null||h.call(t,{loaded:fe(o),total:a})}}))}}),l=[];for(let c=0;c<s;c++)l.push(i()),o.push(0);if(yield Promise.all(l),this.files=this.getAllFiles(yield this.modelManager.cacheManager.list()),this.files.length!==r.length)throw new Error(`Model file not found after download: ${this.url}`);this.size=this.files.reduce((c,u)=>c+u.metadata.originalSize,0)})}remove(){return d(this,null,function*(){this.files=this.getAllFiles(yield this.modelManager.cacheManager.list()),yield this.modelManager.cacheManager.deleteMany(t=>!!this.files.find(e=>e.name===t.name)),this.size=-1})}getAllUrls(){let t=[...xt.parseModelUrl(this.url)];return this.mmprojUrl&&t.push(this.mmprojUrl),this.draftUrl&&t.push(this.draftUrl),t.push(...this.loraUrls),[...new Set(t)]}getAllFiles(t){let e=[];for(let r of this.getAllUrls()){let n=t.find(s=>s.metadata.originalURL===r);n&&e.push(n)}return e}getTotalDownloadSize(t){return d(this,null,function*(){let r=(yield Promise.all(t.map(n=>fetch(n,{method:"HEAD"})))).map(n=>Number(n.headers.get("content-length")||"0"));return fe(r)})}},xt=class At{constructor(e={}){p(this,"cacheManager"),p(this,"params"),p(this,"logger"),this.cacheManager=e.cacheManager||new kt,this.params=e,this.logger=e.logger||console}static parseModelUrl(e){var r;if(Array.isArray(e))return e;let n=/-(\d{5})-of-(\d{5})\.gguf(?:\?.*)?$/,s=e.match(/\.gguf(\?.*)?$/),a=(r=s?.[1])!=null?r:"",o=e.match(n);if(!o)return[e];let i=e.replace(n,""),l=o[2];return Array.from({length:Number(l)},(u,h)=>(h+1).toString().padStart(5,"0")).map(u=>`${i}-${u}-of-${l}.gguf${a}`)}getModels(){return d(this,arguments,function*(e={}){var r;let n=yield this.cacheManager.list(),s=[];for(let a of n){if(!a.metadata.originalURL)continue;let o=At.parseModelUrl(a.metadata.originalURL),i=a.metadata.mmprojURL,l=o.length===1||o[0]===a.metadata.originalURL,c=a.metadata.originalURL===a.metadata.draftURL||!!((r=a.metadata.loraURLs)!=null&&r.includes(a.metadata.originalURL));l&&!c&&s.push(new Me(this,a.metadata.originalURL,i,n,{draftUrl:a.metadata.draftURL,loraUrls:a.metadata.loraURLs}))}return e.includeInvalid||(s=s.filter(a=>a.validate()==="valid")),s})}downloadModel(e){return d(this,arguments,function*(r,n={}){let s=ie(r)?{url:r}:r;if(!hn(s.url))throw new w(`Invalid model URL: ${s.url}; URL must ends with ".gguf"`,"download_error");let a=new Me(this,s.url,s.mmprojUrl,void 0,{draftUrl:s.draftUrl,loraUrls:s.loraUrls});return a.validate()!=="valid"&&(yield a.refresh(n)),a})}getModelOrDownload(e){return d(this,arguments,function*(r,n={}){var s;let a=yield this.getModels(),o=(l,c)=>l.length===c.length&&l.every((u,h)=>u===c[h]),i=a.find(l=>{var c;return l.url===r.url&&l.mmprojUrl===r.mmprojUrl&&l.draftUrl===r.draftUrl&&o(l.loraUrls,(c=r.loraUrls)!=null?c:[])});return i?((s=n.progressCallback)==null||s.call(n,{loaded:i.size,total:i.size}),i):this.downloadModel(r,n)})}clear(){return d(this,null,function*(){yield this.cacheManager.clear()})}};var tt={wasm:"https://cdn.jsdelivr.net/npm/@wllama/wllama-compat@4.0.0/wasm/wllama.wasm"},Yn=D(M({},console),{debug:()=>{}}),w=class extends Error{constructor(t,e="unknown_error"){super(t),p(this,"type"),this.type=e}},re=class extends Error{constructor(){super("Operation aborted"),p(this,"name","AbortError")}},nt=class extends Error{constructor(t,e){super(t),p(this,"name","RuntimeError"),p(this,"stack"),this.stack=e}},Pn=t=>{let e=new Int16Array(t.length);for(let s=0;s<t.length;s++)e[s]=Math.max(-1,Math.min(1,t[s]))*32767;let r=new Uint8Array(e.buffer),n="";for(let s=0;s<r.length;s+=32768)n+=String.fromCharCode(...r.subarray(s,s+32768));return btoa(n)};var Fn=8,Ln=20,On=class{constructor(t,e){this.proxy=t,this.reqId=e,p(this,"closed",!1),p(this,"pending",[]),p(this,"wakeUp",()=>{}),p(this,"sent",!1)}send(t){return d(this,null,function*(){if(!(yield this.proxy.wllamaAction("realtime_send",{_name:"rtsd_req",req_id:this.reqId,data_json:JSON.stringify(t)})).success)throw new w("Realtime session is closed","inference_error");this.sent=!0,this.wakeUp()})}appendAudio(t){return d(this,null,function*(){yield this.send({type:"input_audio_buffer.append",audio:Pn(t)})})}events(){return Ne(this,null,function*(){let t=0;for(;this.pending.length>0||!this.closed;){if(this.pending.length>0){yield this.pending.shift();continue}let e=yield new V(this.proxy.wllamaAction("get_result",{_name:"gres_req",req_id:this.reqId}));e.has_more||(this.closed=!0),this.sent&&(this.sent=!1,t=0),e.data_json?(t=0,this.pending.push(...JSON.parse(e.data_json))):++t>Fn&&(yield new V(new Promise(r=>{let n=setTimeout(r,Ln);this.wakeUp=()=>{clearTimeout(n),r()}})))}})}close(){return d(this,null,function*(){this.closed||(this.closed=!0,this.pending=[],this.wakeUp(),yield this.proxy.wllamaAction("cancel",{_name:"cncl_req",req_id:this.reqId}))})}},Mt=class Ee{constructor(e,r={}){p(this,"cacheManager"),p(this,"modelManager"),p(this,"compat",null),p(this,"proxy",null),p(this,"rpcWorkers",[]),p(this,"exitCount",0),p(this,"config"),p(this,"pathConfig"),p(this,"useMultiThread",!1),p(this,"nbThreads",1),p(this,"useEmbeddings",!1),p(this,"useRerank",!1),p(this,"loadedContextInfo",null),p(this,"seed"),p(this,"bosToken",-1),p(this,"eosToken",-1),p(this,"eotToken",-1),p(this,"eogTokens",new Set),p(this,"addBosToken",!1),p(this,"addEosToken",!1),p(this,"mediaMarker"),p(this,"chatTemplate"),p(this,"metadata"),p(this,"hasEncoder",!1),p(this,"decoderStartToken",-1),p(this,"chatTemplateKwargs",{});var n,s,a;if(dn(),!e)throw new w("AssetsPathConfig is required");this.pathConfig=e,this.config=r,this.cacheManager=(n=r.cacheManager)!=null?n:new kt,this.modelManager=(a=r.modelManager)!=null?a:new xt({cacheManager:this.cacheManager,logger:(s=r.logger)!=null?s:console,parallelDownloads:r.parallelDownloads,allowOffline:r.allowOffline}),this.setCompat("default")}logger(){var e;return(e=this.config.logger)!=null?e:console}checkModelLoaded(){if(!this.isModelLoaded())throw new w("loadModel() is not yet called","model_not_loaded")}static getLibllamaVersion(){return me}setCompat(e,r){this.compat=e==="default"?tt:e}isModelLoaded(){return!!this.proxy&&!!this.metadata}getBOS(){return this.bosToken}getEOS(){return this.eosToken}getEOT(){return this.eotToken}isTokenEOG(e){return e===this.eosToken||e===this.eotToken||this.eogTokens.has(e)}getDecoderStartToken(){return this.decoderStartToken}getModelMetadata(){return this.checkModelLoaded(),this.metadata}isMultithread(){return this.checkModelLoaded(),this.useMultiThread}getNumThreads(){return this.checkModelLoaded(),this.useMultiThread?this.nbThreads:1}isEncoderDecoderArchitecture(){return this.checkModelLoaded(),this.hasEncoder}mustAddBosToken(){return this.checkModelLoaded(),this.addBosToken}mustAddEosToken(){return this.checkModelLoaded(),this.addEosToken}getChatTemplate(){var e;return this.checkModelLoaded(),(e=this.chatTemplate)!=null?e:null}isSupportWebGPU(){return $e()}loadModelFromUrl(e){return d(this,arguments,function*(r,n={}){var s;let a=ie(r)?{url:r}:r,i=((s=n.useCache)!=null?s:!0)?yield this.modelManager.getModelOrDownload(a,n):yield this.modelManager.downloadModel(a,n);return yield this.loadModel(i,n)})}loadModelFromHF(e){return d(this,arguments,function*(r,n={}){let s=yield Mn(r);return yield this.loadModelFromUrl(s,n)})}loadModel(e){return d(this,arguments,function*(r,n={}){var s,a,o,i,l,c,u,h,y,m,f,g,v;let _;if(r instanceof Me){let k=r;_=yield k.open();let T=k.draftUrl?k.files.findIndex(R=>R.metadata.originalURL===k.draftUrl):-1;if(T>=0){let[R]=_.splice(T,1);n=D(M({},n),{spec_draft_model:(s=n.spec_draft_model)!=null?s:R})}}else _=[...r];if(_.some(k=>k.size===0))throw new w("Input model (or splits) must be non-empty Blob or File","load_error");if(!this.pathConfig.default)throw new w('"default" is missing from pathConfig',"load_error");if(this.proxy)throw new w("Module is already initialized","load_error");let b=yield We(),S=Math.floor((navigator.hardwareConcurrency||1)/2),P=(a=n.n_threads)!=null?a:S;this.nbThreads=P,this.useMultiThread=b&&P>1;let F=((o=n.lora_adapters)!=null?o:[]).map(k=>M({},k)),G=F.flatMap(k=>k.blob?[k.blob]:[]),N;try{N=yield ln(_,n.spec_draft_model instanceof Blob?n.spec_draft_model:void 0,G)}catch(k){throw new w(k.message,"load_error")}let j=0,$=[...F.map(k=>{var T;let R=k.blob?`/models/${N.loras[j++].name}`:k.path;if(!R)throw new w("A LoRA adapter needs a path or a blob","load_error");return{path:R,scale:(T=k.scale)!=null?T:1}}),...N.loras.slice(G.length).map(k=>({path:`/models/${k.name}`,scale:1}))],q=this.getWorkerResources();n.n_gpu_layers===0?q.noWebGPU=!0:he()&&$e()&&(q.compat||oe())&&this.logger().warn("WebGPU on Firefox is slower than on other browsers, due to a Firefox bug (https://bugzilla.mozilla.org/show_bug.cgi?id=1870699). wllama works around most of it, see https://github.com/ngxson/wllama/issues/296");let B=this.pickRpcWorkers(n,q),I=n.rpc_workers===void 0?this.autoRpcMemMax(N.llm,q):void 0;this.proxy=new pe(q,this.useMultiThread?P:0,(i=this.config.suppressNativeLog)!=null?i:!1,this.logger());let A=(l=n.log_level)!=null?l:2;this.config.suppressNativeLog&&(A=9999);let C=this.proxy,z=[],L=()=>d(this,null,function*(){if(this.proxy===C)yield this.exit();else{yield C.wllamaExit();for(let k of z)yield k.wllamaExit()}}),U;try{let k=yield this.startRpcWorkers(B,q,z);yield C.moduleInit(N.all,k),this.logger().debug("Calling wllamaStart...");let T=yield C.wllamaStart();if(!T.success)throw new w(`Error while calling start function, result = ${T}`);if(yield this.checkWasmVersion(T.version),this.logger().debug("Loading model..."),U=yield C.wllamaAction("load",{_name:"load_req",log_level:A,use_mmap:!se(q.compat),use_mlock:!1,n_gpu_layers:(c=n.n_gpu_layers)!=null?c:99999,token_embd_on_gpu:(u=n.token_embd_on_gpu)!=null?u:!0,rpc_mem_max:I,n_ctx:(h=n.n_ctx)!=null?h:1024,n_threads:this.useMultiThread?P:1,n_ctx_auto:!1,mmproj_path:N.mmproj?`/models/${pt}`:void 0,model_paths:N.llm.map(R=>`models/${R.name}`),embeddings:n.embeddings,offload_kqv:n.offload_kqv,n_batch:n.n_batch,n_ubatch:n.n_ubatch,pooling_type:n.pooling_type,rope_scaling_type:n.rope_scaling_type,rope_freq_base:n.rope_freq_base,rope_freq_scale:n.rope_freq_scale,yarn_ext_factor:n.yarn_ext_factor,yarn_attn_factor:n.yarn_attn_factor,yarn_beta_fast:n.yarn_beta_fast,yarn_beta_slow:n.yarn_beta_slow,yarn_orig_ctx:n.yarn_orig_ctx,cache_type_k:n.cache_type_k,cache_type_v:n.cache_type_v,n_parallel:(y=n.n_parallel)!=null?y:4,kv_unified:(m=n.kv_unified)!=null?m:!0,flash_attn:n.flash_attn,swa_full:n.swa_full,chat_template:n.chat_template,jinja:n.jinja,reasoning:n.reasoning,image_min_tokens:n.image_min_tokens,image_max_tokens:n.image_max_tokens,warmup:n.warmup,no_kv_offload:n.no_kv_offload,mmproj_offload:n.mmproj_offload,cont_batching:n.cont_batching,n_keep:n.n_keep,ctx_shift:n.ctx_shift,cache_idle_slots:n.cache_idle_slots,n_cache_reuse:n.n_cache_reuse,lora_paths:$.length?$.map(R=>R.path):void 0,lora_scales:$.length?$.map(R=>{var x;return(x=R.scale)!=null?x:1}):void 0,lora_init_without_apply:n.lora_init_without_apply,spec_draft_model:N.draft?`/models/${gt}`:n.spec_draft_model,spec_draft_ngl:n.spec_draft_ngl,spec_draft_n_max:n.spec_draft_n_max,spec_draft_n_min:n.spec_draft_n_min,spec_draft_p_min:n.spec_draft_p_min,spec_draft_threads:n.spec_draft_threads,spec_draft_threads_batch:n.spec_draft_threads_batch,spec_type:(g=n.spec_type)!=null?g:(f=N.draft)==null?void 0:f.spec_type,spec_ngram_simple_size_n:n.spec_ngram_simple_size_n,spec_ngram_simple_size_m:n.spec_ngram_simple_size_m,spec_ngram_simple_min_hits:n.spec_ngram_simple_min_hits,spec_ngram_mod_n_min:n.spec_ngram_mod_n_min,spec_ngram_mod_n_max:n.spec_ngram_mod_n_max,spec_ngram_mod_n_match:n.spec_ngram_mod_n_match,kv_overrides_keys:n.kv_overrides?Object.keys(n.kv_overrides):void 0,kv_overrides_vals:n.kv_overrides?Object.values(n.kv_overrides):void 0,reasoning_budget_tokens:n.reasoning_budget_tokens,reasoning_budget_message:n.reasoning_budget_message,reasoning_format:n.reasoning_format,skip_chat_parsing:n.skip_chat_parsing,prefill_assistant:n.prefill_assistant}),!U.success&&!U.n_rpc_workers)throw new w("Failed to load model","load_error")}catch(k){throw yield L(),k}if(!U.success){this.logger().debug(`The model does not fit in one wasm instance, using ${U.n_rpc_workers} rpc workers`);let k=this.exitCount;if(yield L(),this.exitCount!==k+1)throw new w("exit() was called while the model was loading","load_error");return yield this.loadModel(_,D(M({},n),{rpc_workers:U.n_rpc_workers}))}let E=D(M({},U),{metadata:{}});for(let k=0;k<U.metadata_key.length;k++)E.metadata[U.metadata_key[k]]=U.metadata_val[k];this.seed=n.seed,this.bosToken=E.token_bos,this.eosToken=E.token_eos,this.eotToken=E.token_eot,this.useEmbeddings=!!n.embeddings,this.useRerank=n.pooling_type=="rank",this.metadata={hparams:{nVocab:E.n_vocab,nCtxTrain:E.n_ctx_train,nEmbd:E.n_embd,nLayer:E.n_layer},meta:E.metadata},this.hasEncoder=!!E.has_encoder,this.decoderStartToken=E.token_decoder_start,this.addBosToken=E.add_bos_token,this.addEosToken=E.add_eos_token,this.chatTemplate=E.metadata["tokenizer.chat_template"],this.loadedContextInfo=E,this.eogTokens=new Set(E.list_tokens_eog),this.mediaMarker=E.media_marker,this.chatTemplateKwargs=(v=n.default_template_kwargs)!=null?v:{},this.logger().debug({loadedCtxInfo:E})})}getLoadedContextInfo(){if(this.checkModelLoaded(),!this.loadedContextInfo)throw new w("Loaded context info is not available");return M({},this.loadedContextInfo)}createEmbedding(e){return d(this,null,function*(){if(this.checkModelLoaded(),!this.useEmbeddings)throw new w("Embeddings is not enabled. Please set it via LoadModelParams.embeddings");if(e.embd_normalize!==void 0&&(!Number.isInteger(e.embd_normalize)||e.embd_normalize<-1))throw new w("embd_normalize must be an integer >= -1","inference_error");let{input:r,files:n}=this.prepareEmbeddingInput(e.input),s=yield this.proxy.wllamaAction("embedding",{_name:"embd_req",data_json:JSON.stringify(D(M({},e),{input:r})),files:n.map(a=>new Uint8Array(a))});if(!s.success)throw new w(s.message||"Model failed to start inference","inference_error");return yield this.getResponse(e,!1,s.req_id)})}createRerank(e){return d(this,null,function*(){var r,n;if(this.checkModelLoaded(),!this.useEmbeddings||!this.useRerank)throw new w("Rerank is not enabled. Please set it via LoadModelParams: embeddings = true and pooling_type = rank");let s=(r=e.top_n)!=null?r:e.documents.length,a=0,o=[];for(let i=0;i<e.documents.length;i++){let l=yield this.proxy.wllamaAction("rerank",{_name:"rrnk_req",data_json:JSON.stringify({query:e.query,document:e.documents[i]})});if(!l.success)throw new w("Model failed to start reranking","inference_error");let{score:c,tokens_evaluated:u}=yield this.getSingleResult(l.req_id,"reranking");a+=u,o.push({index:i,score:c})}return o.sort((i,l)=>l.score-i.score),{model:(n=this.getModelMetadata().meta["general.name"])!=null?n:"",object:"list",usage:{prompt_tokens:a,total_tokens:a},results:o.slice(0,s).map(({index:i,score:l})=>({index:i,relevance_score:l}))}})}createSystemOne(e){return d(this,null,function*(){this.checkModelLoaded();let r=yield this.proxy.wllamaAction("systemone",{_name:"sys1_req",data_json:JSON.stringify(e)});if(!r.success)throw new w("Model failed to start systemone","inference_error");return yield this.getSingleResult(r.req_id,"systemone")})}createSpeech(e){return d(this,null,function*(){this.checkModelLoaded();let r=this.getSpeechChunks(e,this.proxy);if(e.stream)return r;try{for(var n=at(r),s,a,o;s=!(a=yield n.next()).done;s=!1){let i=a.value;if(i.final)return{audio:i.audio,sample_rate:i.sample_rate}}}catch(i){o=[i]}finally{try{s&&(a=n.return)&&(yield a.call(n))}finally{if(o)throw o[0]}}throw new w("No speech result received","inference_error")})}createTranscription(e){return d(this,null,function*(){if(this.checkModelLoaded(),!this.supportInputModality("audio"))throw new w("Audio input is not supported by the loaded model","inference_error");if(e.stream&&e.onData)yield this.createCompletionImpl(e);else return e.stream?yield this.createCompletionGenerator(e):yield this.createCompletionImpl(D(M({},e),{stream:!1}))})}createRealtimeSession(){return d(this,arguments,function*(e={}){this.checkModelLoaded();let r=this.seed!==void 0?{seed:this.seed}:{},n=yield this.proxy.wllamaAction("realtime_start",{_name:"rtst_req",data_json:JSON.stringify(M(M({},r),e))});if(!n.success)throw new w(n.message||"Model failed to start realtime session","inference_error");return new On(this.proxy,n.req_id)})}createChatCompletion(e){return d(this,null,function*(){var r;if(Object.keys(this.chatTemplateKwargs).length>0&&(e=D(M({},e),{chat_template_kwargs:M(M({},this.chatTemplateKwargs),(r=e.chat_template_kwargs)!=null?r:{})})),e.stream&&e.onData)yield this.createCompletionImpl(e);else return e.stream?yield this.createCompletionGenerator(e):yield this.createCompletionImpl(D(M({},e),{stream:!1}))})}createCompletion(e){return d(this,null,function*(){if(e.stream&&e.onData)yield this.createCompletionImpl(e);else return e.stream?yield this.createCompletionGenerator(e):yield this.createCompletionImpl(D(M({},e),{stream:!1}))})}createCompletionImpl(e){return d(this,null,function*(){this.checkModelLoaded();let r=!!e.stream,n=!!e.messages,s=!!e.file,a={};this.seed!==void 0&&(a.seed=this.seed);let o=[];if(s){let l=e,{file:c}=l,u=Oe(l,["file"]);o=[c];let h={};for(let y of["stream","max_tokens","temperature"])u[y]!==void 0&&(h[y]=String(u[y]));e=M(M({},u),h)}if(n){let l=this.prepareMultimodalInput(e);e=l.params,o=l.files}let i=yield this.proxy.wllamaAction("completion",{_name:"cmpl_req",is_chat:n,is_asr:s,data_json:JSON.stringify(M(M({},e),a)),files:o.map(l=>new Uint8Array(l))});if(!i.success)throw new w("Model failed to start inference","inference_error");return yield this.getResponse(e,r,i.req_id)})}createCompletionGenerator(e){return new Promise(r=>{let n=mn(s=>{this.createCompletionImpl(D(M({},e),{onData:a=>s(a)})).then(()=>s(void 0,!0)).catch(a=>s(void 0,!1,a))});r(n())})}supportInputModality(e){if(this.checkModelLoaded(),e==="image")return!!this.loadedContextInfo.has_image_input;if(e==="audio")return!!this.loadedContextInfo.has_audio_input;if(e==="video")return!!this.loadedContextInfo.has_video_input;throw new w("Unsupported modality: "+e,"unknown_error")}saveSlotState(e=0){return d(this,null,function*(){this.checkModelLoaded();let r=yield this.proxy.wllamaAction("slot_save",{_name:"slsv_req",id_slot:e});if(!r.success)throw new w(r.message||"Failed to save slot state","inference_error");return r.data})}restoreSlotState(e,r=0){return d(this,null,function*(){this.checkModelLoaded();let n=yield this.proxy.wllamaAction("slot_restore",{_name:"slrs_req",id_slot:r,data:e});if(!n.success)throw new w(n.message||"Failed to restore slot state","inference_error");return n.n_tokens})}tokenize(e){return d(this,arguments,function*(r,n={}){var s,a,o;this.checkModelLoaded();let i=yield this.proxy.wllamaAction("tokenize",{_name:"tokn_req",data_json:JSON.stringify({content:r,add_special:(s=n.addSpecial)!=null?s:!1,parse_special:(a=n.parseSpecial)!=null?a:!0,with_pieces:(o=n.withPieces)!=null?o:!1})});return JSON.parse(i.data_json).tokens})}detokenize(e){return d(this,null,function*(){this.checkModelLoaded();let r=yield this.proxy.wllamaAction("detokenize",{_name:"dtkn_req",data_json:JSON.stringify({tokens:e})});return JSON.parse(r.data_json).content})}exit(){return d(this,null,function*(){this.exitCount++;let e=this.proxy,r=this.rpcWorkers;this.proxy=null,this.rpcWorkers=[],yield e?.wllamaExit();for(let n of r)yield n.wllamaExit()})}pickRpcWorkers(e,r){if(e.rpc_workers!==void 0){let n=e.rpc_workers;if(!Number.isInteger(n)||n<0||n>Ge)throw new w(`rpc_workers must be an integer from 0 to ${Ge}`,"load_error");if(e.rpc_workers>0&&!this.useMultiThread)throw new w("rpc_workers needs multi-thread, see the Cross-Origin headers in README","load_error");if(e.rpc_workers>0&&!se(r.compat))throw new w(Ee.RPC_NEEDS_ASYNC_READ,"load_error");return e.rpc_workers}return 0}autoRpcMemMax(e,r){let n=e.reduce((s,a)=>s+a.blob.size,0);if(!(n<He.autoMinSize)){if(!se(r.compat)){if(n>=ot.maxFileSize)throw new w(Ee.RPC_NEEDS_ASYNC_READ,"load_error");return}return this.useMultiThread?He.mainMemMax:void 0}}startRpcWorkers(e,r,n){return d(this,null,function*(){var s;if(e<=0)return;let a=16*1024*1024,o=64,i=this.useMultiThread?this.nbThreads:0,l=[];for(let u=0;u<e;u++){let h=5001+u,y=new SharedArrayBuffer(o+2*a),m=new pe(D(M({},r),{noWebGPU:!0}),i,(s=this.config.suppressNativeLog)!=null?s:!1,this.logger());this.rpcWorkers.push(m),n.push(m),yield m.moduleInit([],{env:{},channels:[{port:h,sab:y,role:"server"}]}),yield m.rpcServe(h,Math.max(i,1)),l.push({port:h,sab:y,role:"client"})}return{env:{WLLAMA_RPC_SERVERS:l.map(u=>`127.0.0.1:${u.port}`).join(",")},channels:l}})}testBackendOps(){return d(this,arguments,function*(e=[]){var r;if(!this.pathConfig.default)throw new w('"default" is missing from pathConfig',"load_error");if(!(yield We()))throw new w("Multi-threading is required to run backend ops tests, but it is not supported in the current environment.");let n=new pe(this.getWorkerResources(),0,(r=this.config.suppressNativeLog)!=null?r:!1,this.logger());try{yield n.moduleInit([]);let s=yield n.wllamaStart();if(!s.success)throw new w(`Error while calling start function, result = ${s}`);let a=yield n.wllamaAction("test_backend_ops",{_name:"tbop_req",args:["test-backend-ops",...e]});return{retcode:a.retcode,success:a.success}}finally{yield n.wllamaExit()}})}_getDebugInfo(){return d(this,null,function*(){return this.checkModelLoaded(),yield this.proxy.wllamaDebug()})}jsonDecode(e){try{return JSON.parse(e)}catch{throw this.logger().error("Failed to parse JSON:",e),new w("Failed to parse model output","inference_error")}}replaceMedia(e,r){return e.map(n=>{if(n.type==="text")return n;if(!this.mediaMarker)throw new w("Media marker is undefined","inference_error");return r.push(n.data),{type:"text",text:this.mediaMarker}})}prepareMultimodalInput(e){let r=e.messages,n=[],s=[];for(let a of r)Array.isArray(a.content)?n.push(D(M({},a),{content:this.replaceMedia(a.content,s)})):n.push(a);return{params:D(M({},e),{messages:n}),files:s}}prepareEmbeddingInput(e){let r=[],n=i=>typeof i=="object"&&i!==null&&"type"in i&&(i.type==="text"||i.type==="image"),s=i=>Array.isArray(i)&&i.length>0&&i.every(n),a=i=>{if(i.some(c=>c.type==="text"&&typeof c.text!="string"))throw new w('Text input must contain a string in "text"',"inference_error");let l=this.replaceMedia(i,r).map(c=>c.text).join("");if(l.length===0)throw new w("Input content cannot be empty","inference_error");return l},o=e;if(s(e)?o=a(e):Array.isArray(e)&&e.length>0&&e.every(s)&&(o=e.map(a)),r.length>0&&!this.supportInputModality("image"))throw new w("Image input is not supported by the loaded model","inference_error");return{input:o,files:r}}cancelRequest(e){return d(this,null,function*(){try{yield this.proxy.wllamaAction("cancel",{_name:"cncl_req",req_id:e})}catch(r){this.logger().warn("Failed to cancel request",e,r)}})}getSpeechChunks(e,r){return Ne(this,null,function*(){let n=e,{speaker_ref:s,abortSignal:a}=n,o=Oe(n,["speaker_ref","abortSignal"]);if(a?.aborted)throw new re;if(this.proxy!==r)throw new w("The model of this speech stream is not loaded anymore","inference_error");let i=this.seed!==void 0?{seed:this.seed}:{},l=yield new V(r.wllamaAction("tts",{_name:"tts__req",data_json:JSON.stringify(M(M({},i),o)),files:s?[new Uint8Array(s)]:[]}));if(!l.success)throw new w(l.message||"Model failed to start speech generation","inference_error");let c=l.req_id,u=()=>d(this,null,function*(){this.proxy===r&&(yield this.cancelRequest(c))}),h=()=>{u()};a?.addEventListener("abort",h,{once:!0});let y=!1;try{for(;;){if(a?.aborted)throw new re;let m=yield new V(r.wllamaAction("get_result",{_name:"gres_req",req_id:c}));if(a?.aborted)throw new re;if(y=!m.has_more,m.data_json){let f=this.jsonDecode(m.data_json);if(m.is_error)throw new w(f.message||"Unknown speech error","inference_error");yield{audio:m.data_raw.slice().buffer,sample_rate:f.sample_rate,final:f.final}}if(y)return}}finally{a?.removeEventListener("abort",h),y||(yield new V(u()))}})}getSingleResult(e,r){return d(this,null,function*(){let n=!1;try{for(;;){let s=yield this.proxy.wllamaAction("get_result",{_name:"gres_req",req_id:e}),a=s.data_json;if(a&&a.length>0){if(s.is_error){let o=this.jsonDecode(a);throw new w(o.message||`Unknown ${r} error`,"inference_error")}return n=!0,this.jsonDecode(a)}if(!s.has_more){n=!0;break}}throw new w(`No ${r} result received`,"inference_error")}finally{n||(yield this.cancelRequest(e))}})}getResponse(e,r,n){return d(this,null,function*(){var s,a;let o=null,i=!1;try{for(;;){if((s=e.abortSignal)!=null&&s.aborted)throw new re;let l=yield this.proxy.wllamaAction("get_result",{_name:"gres_req",req_id:n}),c=l.data_json;if(!c||c.length===0){if(l.has_more)continue;i=!0;break}if(c=="null")continue;let u=this.jsonDecode(c);if(o=u,l.is_error)throw this.logger().error("Model returned an error:",u),new w(u.message||"Unknown inference error","inference_error");if(r){Array.isArray(u)||(u=[u]);for(let h of u)(a=e.onData)==null||a.call(e,h),o=h}if(!l.has_more){i=!0;break}}}finally{i||(yield this.cancelRequest(n))}return o})}checkWasmVersion(e){return d(this,null,function*(){let r=s=>s?.split("-").pop();if(r(e)===r(me))return;let n=`wasm file version (${e??"unknown"}) does not match the expected version (${me})`;if(this.config.skipVersionCheck){this.logger().warn(n);return}throw yield this.exit(),new w(`${n}. Use the wasm file from the same release, or set skipVersionCheck to ignore this error`,"version_mismatch")})}getWorkerResources(){let e={wasmPath:qe(this.pathConfig.default),compat:!1};return(he()?!_t():pn())&&(this.compat?(this.compat.wasm===tt.wasm&&(this.logger().warn("Compatibility mode is activated, using resources from CDN. To use local resources, please refer to @wllama/wllama-compat package."),this.logger().warn("IMPORTANT: Performance will be significantly degraded in compatibility mode.")),e.wasmPath=qe(this.compat.wasm),e.jsPath=this.compat.worker,e.compat=!0):this.logger().warn("Not using compat mode, the browser does not support JSPI or wasm relaxed SIMD: WebGPU and models over 4GB are disabled")),he()&&!oe()&&this.logger().warn('This version of Firefox does not support JSPI, WebGPU and models over 4GB are disabled. Consider updating it, or enabling "javascript.options.wasm_js_promise_integration" in "about:config".'),e}};p(Mt,"RPC_NEEDS_ASYNC_READ","The model does not fit in one wasm instance (4GB): rpc workers need a browser with JSPI, or the compat build (see setCompat)");var Dn=Mt;var jn=t=>t/2**32|0,qn=t=>t>>>0;function Et(t,e,r,n){let s=jn(r),a=qn(r);t.setUint32(e,n?a:s,n),t.setUint32(e+4,n?s:a,n)}function Nt(t){return t instanceof Uint8Array||ArrayBuffer.isView(t)&&t.constructor.name==="Uint8Array"&&"BYTES_PER_ELEMENT"in t&&t.BYTES_PER_ELEMENT===1}var le=t=>t?`"${t}" `:"";function ee(t,e=""){if(typeof t!="number")throw new TypeError(le(e)+"expected number, got "+typeof t);if(!Number.isSafeInteger(t)||t<0)throw new RangeError(le(e)+"expected integer >= 0, got "+t);return t}function St(t,e=""){if(typeof t!="boolean")throw new TypeError(le(e)+"expected boolean, got type="+typeof t);return t}function Re(t,e,r=""){if(Nt(t)&&(e===void 0||t.length===e))return t;e!==void 0&&ee(e,"length");let n=Nt(t),s=e!==void 0?` of length ${e}`:"",a=n?`length=${t.length}`:`type=${typeof t}`,o=le(r)+"expected Uint8Array"+s+", got "+a;throw n?new RangeError(o):new TypeError(o)}function Ce(t,e=!0){if(e!==!0&&e!==!1)throw new TypeError('"checkFinished" expected boolean, got type='+typeof e);if(t.destroyed)throw new Error("hash was destroyed");if(e&&t.finished)throw new Error("digest() was already called")}function Rt(t,e){Re(t,void 0,"output");let r=e.outputLen;if(!(t.length>=r))throw new RangeError('"output" expected length >= '+r)}function Te(t){return new DataView(t.buffer,t.byteOffset,t.byteLength)}function Ct(t,e,r,n=!1){let s=Uint8Array.prototype,a=Object.getPrototypeOf,o=ArrayBuffer.isView,i=Object.prototype.hasOwnProperty,l=Object.getOwnPropertyDescriptor(a(s),Symbol.toStringTag).get;return Object.freeze(Object.assign((u,h)=>n&&h!==void 0||!o(u)||a(u)!==s||l.call(u)!=="Uint8Array"||i.call(u,"length")||i.call(u,"buffer")||i.call(u,"byteOffset")||i.call(u,"byteLength")||u.length>e?t(u,h):r(u,u.length),t))}function Bn(t,e,r){let n=e(void 0);return t.outputLen=n.outputLen,t.blockLen=n.blockLen,t.canXOF=n.canXOF,t.create=s=>e(s),r&&Object.assign(t,r),Object.freeze(t)}function Tt(t,e){return Bn((n,s)=>{let a=t(s);try{return a.update(n).digest()}catch(o){throw a.destroy(),o}},t,e)}var It=t=>({oid:Uint8Array.from([6,9,96,134,72,1,101,3,4,2,t])});var ce=class{blockLen;outputLen;canXOF=!1;padOffset;isLE;buffer;view;finished=!1;length=0;pos=0;destroyed=!1;constructor(e,r,n,s){ee(e,"blockLen"),ee(r,"outputLen"),ee(n,"padOffset"),St(s,"isLE"),this.blockLen=e,this.outputLen=r,this.padOffset=n,this.isLE=s,this.buffer=new Uint8Array(e),this.view=Te(this.buffer)}update(e){Ce(this),Re(e);let{view:r,buffer:n,blockLen:s}=this,a=e.length,o=!1;for(let i=0;i<a;){let l=Math.min(s-this.pos,a-i);if(l===s){if(a-i<2*s&&e.byteLength-i>=s){n.set(a===s?e:e.subarray(i,i+s)),this.process(r,0),n.fill(0),i+=s,o=!0;continue}let c=Te(e);for(;s<=a-i;i+=s)this.process(c,i);o=!0;continue}n.set(i===0&&l===a?e:e.subarray(i,i+l),this.pos),this.pos+=l,i+=l,this.pos===s&&(this.process(r,0),this.pos=0,o=!0)}return this.length+=e.length,o&&this.roundClean(),this}digestInto(e){Ce(this),Rt(e,this),this.finished=!0;let{buffer:r,view:n,blockLen:s,isLE:a}=this,{pos:o}=this;r[o++]=128,r.fill(0,o),this.padOffset>s-o&&(this.process(n,0),r.fill(0)),Et(n,s-8,this.length*8,a),this.process(n,0),this.roundClean();let i=this.outputLen,l=i/4,c=this.get();if(i%4||l>c.length)throw new Error("invalid outputLen");for(let u=0,h=0;u<l;u++,h+=4){let y=c[u];a?(e[h]=y,e[h+1]=y>>>8,e[h+2]=y>>>16,e[h+3]=y>>>24):(e[h]=y>>>24,e[h+1]=y>>>16,e[h+2]=y>>>8,e[h+3]=y)}}digest(){let{buffer:e,outputLen:r}=this;this.digestInto(e);let n=e.slice(0,r);return this.destroy(),n}_cloneIntoMeta(e){let{buffer:r,length:n,finished:s,destroyed:a,pos:o}=this;return e.destroyed=a,e.finished=s,e.length=n,e.pos=o,o&&e.buffer.set(r),e}clone(){return this._cloneInto()}};function Ie(t,e,r){let n=0;for(let s=2,a=0;a<t.length;s++){let o=2;for(;s%o;)o++;if(o===s){let i=e(s)%1*4294967296|0;t[a++]=i,n=(n<<5)-n+i|0}}if(n!==r)throw new Error("invalid SHA2 constants");return t}var Ue=Ie(new Uint32Array(8),Math.sqrt,-1516613119);var Ut=Ie(new Int32Array(64),Math.cbrt,-366505483),ue=new Int32Array(new ArrayBuffer(64)),Pe=!1;function zn(t,e,r){t[e]=r>>>24,t[e+1]=r>>>16,t[e+2]=r>>>8,t[e+3]=r}var Wn=new Int32Array(8);function Pt(t,e){let r=t[0],n=t[1],s=t[2],a=t[3],o=t[4],i=t[5],l=t[6],c=t[7],u=0,h=0;for(let y=0;y<64;y+=2){let m=y&15,f=e[m];if(y>=16){let _=e[m+1&15],b=e[m+14&15];f=(f+((_>>>7|_<<25)^(_>>>18|_<<14)^_>>>3)|0)+(e[m+9&15]+((b>>>17|b<<15)^(b>>>19|b<<13)^b>>>10)|0)|0,e[m]=f}u=((c+Ut[y]|0)+f|0)+(l^o&(i^l))|0,u=u+((o>>>6|o<<26)^(o>>>11|o<<21)^(o>>>25|o<<7))|0,h=((r>>>2|r<<30)^(r>>>13|r<<19)^(r>>>22|r<<10))+(r&n^s&(r^n))|0,c=l,l=i,i=o,o=a+u|0,a=s,s=n,n=r,r=u+h|0;let g=y+1&15,v=e[g];if(y>=16){let _=e[g+1&15],b=e[g+14&15];v=(v+((_>>>7|_<<25)^(_>>>18|_<<14)^_>>>3)|0)+(e[g+9&15]+((b>>>17|b<<15)^(b>>>19|b<<13)^b>>>10)|0)|0,e[g]=v}u=((c+Ut[y+1]|0)+v|0)+(l^o&(i^l))|0,u=u+((o>>>6|o<<26)^(o>>>11|o<<21)^(o>>>25|o<<7))|0,h=((r>>>2|r<<30)^(r>>>13|r<<19)^(r>>>22|r<<10))+(r&n^s&(r^n))|0,c=l,l=i,i=o,o=a+u|0,a=s,s=n,n=r,r=u+h|0}t[0]=r+t[0]|0,t[1]=n+t[1]|0,t[2]=s+t[2]|0,t[3]=a+t[3]|0,t[4]=o+t[4]|0,t[5]=i+t[5]|0,t[6]=l+t[6]|0,t[7]=c+t[7]|0}function $n(t,e,r,n,s,a){a.set(r);for(let i=0;;i+=64){let l=Math.min(64,Math.max(0,e-i)),c=0;for(;c+4<=l;c+=4){let m=i+c;s[c>>>2]=t[m]<<24|t[m+1]<<16|t[m+2]<<8|t[m+3]}for(let m=c>>>2;m<16;m++)s[m]=0;let u=0,h=24;for(;c<l;c++,h-=8)u|=t[i+c]<<h;e>=i&&l<64&&(s[c>>>2]=u|128<<h);let y=e-i<56;if(y&&(s[15]=e*8),Pt(a,s),y)break}let o=new Uint8Array(n);for(let i=0;i<n;i+=4)zn(o,i,a[i>>>2]);return o}function Gn(t,e,r,n){let s=!Pe,a=s?ue:new Int32Array(16),o=s?Wn:new Int32Array(8);s&&(Pe=!0);try{return $n(t,e,r,n,a,o)}finally{for(let i=0;i<16;i++)a[i]=0;for(let i=0;i<8;i++)o[i]=0;s&&(Pe=!1)}}function Hn(t,e){let r=t.outputLen;return Ct(t,119,(n,s)=>Gn(n,s,e,r))}var Fe=class extends ce{S;constructor(e,r){super(64,e,8,!1);let n=new Int32Array(8);n.set(r),this.S=n}get(){return this.S}_cloneInto(e){return(e||=new this.constructor).S.set(this.S),this._cloneIntoMeta(e)}process(e,r){for(let n=0;n<16;n++,r+=4)ue[n]=e.getInt32(r,!1);Pt(this.S,ue)}roundClean(){for(let e=0;e<16;e++)ue[e]=0}destroy(){this.destroyed=!0,this.buffer.fill(0);for(let e=0;e<8;e++)this.S[e]=0}},Le=class extends Fe{constructor(){super(32,Ue)}};var Vn=Hn(Tt(()=>new Le,It(1)),Ue);export{Dn as Wllama,Vn as sha256};
