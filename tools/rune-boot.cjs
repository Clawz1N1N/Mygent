// Node SEA only supports dynamic import of built-ins from its injected main.
// This file-backed module resolves the ESM host and its asynchronous dependencies.
module.exports=async function launch(binary,args=[]){
  const {runRune}=await import('./start-rune.mjs')
  return runRune(binary,args)
}
