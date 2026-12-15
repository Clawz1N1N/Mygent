// The installed web shell, including the Safari fallback, must not depend on a CDN.
import { build } from "esbuild";
import { copyFile, readFile } from "node:fs/promises";

const license = await readFile("node_modules/@noble/hashes/LICENSE","utf8");
await build({
  stdin:{
    contents:'export {Wllama} from "@wllama/wllama"; export {sha256} from "@noble/hashes/sha2.js";',
    resolveDir:process.cwd()
  },
  banner:{js:"/*! wllama Copyright (c) 2024 Xuan Son NGUYEN\nllama.cpp Copyright (c) 2023-2026 The ggml authors\n"+license+"*/"},
  outfile:"apps/web/engine-runtime.js",bundle:true,minify:true,format:"esm",legalComments:"inline"
});
await copyFile("node_modules/@wllama/wllama/esm/wasm/wllama.wasm","apps/web/engine.wasm");
await copyFile("node_modules/@wllama/wllama-compat/wasm/wllama.wasm","apps/web/engine-compat.wasm");
