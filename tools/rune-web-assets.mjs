// wasm-bindgen emits both inlineN.js and crate-relative source trees.
// Include referenced modules only, never publish an arbitrary snippets tree.
export function runeModules(glue) {
  const paths=new Set()
  for(const [,path] of glue.matchAll(/['"]\.\/(snippets\/[^'"\r\n]+)['"]/g)){
    if(!/^snippets\/(?:[\w-]+\/)+[\w-]+\.js$/.test(path))
      throw Error('Unexpected Rune module path')
    paths.add(path)
  }
  return [...paths].sort()
}

export function runeIndex(source){
  const scripts='<script type="module" src="app.js"></script>\n<script type="module" src="workspace.js"></script>'
  source=source.replaceAll('\r\n','\n')
  if(!source.includes(scripts))throw Error('Unexpected workspace entry')
  return source.replace(scripts,'<script type="module" src="rune-launch.js"></script>')
}
