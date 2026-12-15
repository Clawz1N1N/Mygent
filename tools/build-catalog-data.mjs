// Manual refresh only. Review the pinned revisions, file names and LFS hashes before publishing.
import {writeFile} from "node:fs/promises";

const sources=[
  "LiquidAI/LFM3-1.7B-GGUF",
  "bartowski/SmolLM2-135M-Instruct-GGUF",
  "Qwen/Qwen3-0.6B-GGUF",
  "LiquidAI/LFM2.5-1.2B-Instruct-GGUF",
  "bartowski/SmolLM2-360M-Instruct-GGUF",
  "Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF",
  "Qwen/Qwen3-1.7B-GGUF",
  "unsloth/gemma-3-1b-it-GGUF",
  "Qwen/Qwen3-4B-GGUF"
];
const data=await Promise.all(sources.map(async repo=>{
  const response=await fetch("https://huggingface.co/api/models/"+repo+"?blobs=true");
  if (!response.ok) throw Error(repo+" "+response.status);
  const {id,sha,gguf,siblings,downloads,likes,cardData}=await response.json();
  const files=siblings.filter(f=>/[-.]q(4_k_m|8_0)\.gguf$/i.test(f.rfilename))
    .map(({rfilename,size,lfs})=>({path:rfilename,bytes:size,sha256:lfs.sha256}));
  if(!gguf?.total || !files.length) throw Error(repo+" missing metadata");
  return {id,sha,params:gguf.total,architecture:gguf.architecture,downloads,likes,license:cardData?.license,files};
}));
await writeFile("apps/web/catalog-data.js","// Generated via node tools/build-catalog-data.mjs\nexport const starters="+JSON.stringify(data,null,2)+";\n");
