// Browser-only Transformers.js with just the CPU ONNX runtime and one SIMD binary.
import {build} from 'esbuild'
import {resolve} from 'node:path'
import {copyFile,readFile} from 'node:fs/promises'

const base=resolve(process.argv[2]||'.','node_modules')
const hf=resolve(base,'@huggingface/transformers')
const ort=resolve(base,'onnxruntime-web/dist')
const version=JSON.parse(await readFile(resolve(hf,'package.json'),'utf8')).version
if(version!=='3.8.1')throw Error('Expected @huggingface/transformers 3.8.1')
await build({
  stdin:{contents:"export {pipeline,env} from '@huggingface/transformers'",resolveDir:base},
  alias:{'onnxruntime-web':resolve(ort,'ort.wasm.bundle.min.mjs')},
  platform:'browser',format:'esm',bundle:true,minify:true,legalComments:'inline',
  outfile:'apps/web/speech-runtime.js'
})
await copyFile(resolve(ort,'ort-wasm-simd-threaded.wasm'),'apps/web/speech-runtime.wasm')
await copyFile(resolve(ort,'ort-wasm-simd-threaded.mjs'),'apps/web/speech-onnx.js')
await copyFile(resolve(hf,'LICENSE'),'apps/web/speech-transformers-license.txt')
