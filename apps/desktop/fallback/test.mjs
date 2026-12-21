// Windows only. Run after building the fallback and unpacking the Electron runtime.
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {access, mkdir, mkdtemp, rm} from 'node:fs/promises'
import {createServer} from 'node:http'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const cwd = fileURLToPath(new URL('../../../', import.meta.url))
const source=process.argv[2]==='--source'
const packaged = process.argv[2] === "--packaged"
const exe = resolve(packaged ? join(cwd,'target/release/mygent.exe') : (source?null:process.argv[2]) || join(cwd, 'target/windows-fallback/MygentView.exe'))
// A packaged recovery must start without a Chromium archive on disk.
const runtime = resolve(source||packaged?process.execPath:process.argv[3] || join(cwd, 'target/runtime6/electron/electron.exe'))
await Promise.all([access(exe), access(runtime)])
await mkdir(join(cwd, 'target'), {recursive: true})
const root = await mkdtemp(join(cwd, 'target', 'mygent-webview-'))
const app = createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html')
  res.end(`<title>Fixture</title>
    <input type="search" placeholder="Search">
    <button onclick="this.innerText='Done '+document.querySelector('input').value">Run</button>
    <div></div><script>
      document.querySelector('div').textContent = window.mygentDesktop || window.mygentControls
        ? 'Untrusted' : 'Guest isolated'
    </script>`)
})
try {
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  const env = {
    ...process.env,
    MYGENT_WEBVIEW_FIXTURE: 'http://127.0.0.1:' + app.address().port + '/',
    MYGENT_DATA: root, MYGENT_ELECTRON: runtime, TEMP: root, TMP: root
  }
  if (packaged) Object.assign(env, {
    MYGENT_USE_WEBVIEW2:'1', MYGENT_WEBVIEW_TEST:'1', MYGENT_DESKTOP_DATA:root
  })
  if(packaged){
    delete env.MYGENT_ELECTRON
    delete env.MYGENT_RUNTIME_ZIP
    if(process.argv[3])env.MYGENT_RUNTIME_ZIP=resolve(process.argv[3])
  }
  if(source)env.MYGENT_WEBVIEW_TEST='1'
  const child = spawn(source?runtime:exe, source?['apps/desktop/shell/fallback.cjs','--start-view','--source']:packaged ? [] : ['--self-test'], {
    cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  })
  child.stdout.pipe(process.stdout)
  child.stderr.pipe(process.stderr)
  const [code] = await once(child, 'exit')
  process.exitCode = code ?? 1
} finally {
  app.close()
  await rm(root, {recursive: true, force: true, maxRetries: 12, retryDelay: 100})
}
