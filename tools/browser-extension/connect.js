// Isolated world. Never accept requests from other frames or arbitrary loopback sites.
if (window === window.top && (
  location.origin === 'https://clawz1n1n.github.io' && ['/Mygent/', '/Mygent/index.html'].includes(location.pathname) ||
  ['http://127.0.0.1:17347', 'http://127.0.0.1:17349'].includes(location.origin) && ['/', '/index.html'].includes(location.pathname)
)) {
  const origin = location.origin
  addEventListener('message', async event => {
    const data = event.data
    if (event.source !== window || event.origin !== origin || data?.source !== 'mygent-browser' ||
        typeof data.id !== 'string' || !/^[\w-]{1,80}$/.test(data.id)) return
    const {id, action, url, target, text, direction} = data
    let response
    try {
      response = await chrome.runtime.sendMessage({action, url, target, text, direction})
    } catch {
      response = {ok:false, error:'Reload Mygent to reconnect the extension.'}
    }
    window.postMessage({source:'mygent-browser-result', id, ...response}, origin)
  })
}
