function platform() {
  if (typeof window === 'undefined' || window.top !== window) return null
  const {protocol, host, pathname} = window.location
  if (pathname !== '/index.html') return null
  if (protocol === 'https:' && host === 'appassets.androidplatform.net' &&
      typeof window.MygentAndroid?.device === 'function') return 'Android'
  if (protocol === 'mygent:' && host === 'localhost' &&
      typeof window.webkit?.messageHandlers?.mygentDevice?.postMessage === 'function') return 'iOS'
  return null
}

async function request(op, args = {}) {
  const body = {...args, op}
  const host = platform()
  if (!host) throw new Error('Requires the Mygent mobile app')
  const result = host === 'Android'
    ? JSON.parse(window.MygentAndroid.device(JSON.stringify(body)))
    : await window.webkit.messageHandlers.mygentDevice.postMessage(body)
  if (!result || result.error) throw new Error(result?.error || 'Device not responding')
  return result
}

export function supportsNativeModels() { return !!platform() }

export async function downloadNativeModel(url, {sha256, bytes} = {}) {
  if (typeof url !== 'string' || url.length > 1024 ||
      !/^https:\/\/huggingface\.co\/[\w-][\w.+-]*\/[\w-][\w.+-]*\/resolve\/[a-f0-9]{40}\/([\w-](?:[\w.-]|%2B)*\/)*[\w-](?:[\w.-]|%2B)*\.[gG][gG][uU][fF]$/.test(url) ||
      typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256) ||
      !Number.isSafeInteger(bytes) || bytes < 24) throw new Error('Invalid GGUF metadata')
  const reply = await request('download', {url, sha256, bytes})
  window.dispatchEvent(new Event('mygent-transfer'))
  return reply.message
}

export function mountMobile(root) {
  const host = platform()
  if (!host) return
  function append(parent, tag, text = '') {
    const element = document.createElement(tag)
    element.textContent = text
    parent.append(element)
    return element
  }
  const section = append(root, 'section')
  section.className = 'hub-section mobile-device'
  const title = append(section, 'h3', host)
  const stats = append(section, 'dl')
  const details = append(section, 'p')
  const transfer = append(section, 'p')
  const tools = append(section, 'div')
  const status = append(section, 'output')
  status.setAttribute('aria-live', 'polite')
  function button(text, perform, parent = tools) {
    const action = append(parent, 'button', text)
    action.type = 'button'
    action.onclick = async () => {
      status.textContent = ''
      action.disabled = true
      try {
        const result = await perform()
        status.textContent = result?.message || ''
      } catch (error) { status.textContent = String(error?.message || error) }
      finally { action.disabled = false }
    }
    return action
  }
  let timer, renderPeers
  async function refresh() {
    clearTimeout(timer)
    const info = await request('probe')
    renderPeers?.(info)
    title.textContent = info.system + ' · Mygent'
    const gib = n => n > 0 ? (n / 2 ** 30).toFixed(1) + ' GiB' : '—'
    stats.replaceChildren()
    for (const [name, value] of [
      ['RAM', gib(info.ram)], ['Free space', gib(info.free)],
      ['Battery', info.battery >= 0 && info.battery <= 100 ? info.battery + '%' : '—'],
      ['App UID', info.uid]
    ]) {
      const row = append(stats, 'div')
      append(row, 'dt', name)
      append(row, 'dd', String(value))
    }
    details.textContent = [info.environment, info.service && ('Shizuku · ' + info.service)].filter(Boolean).join('. ')
    transfer.textContent = info.status || ''
    cancel.hidden = !info.active
    if (service) service.disabled = info.service !== 'permission required'
    if (info.active && section.isConnected && !document.hidden) timer = setTimeout(update, 3000)
  }
  function update() {
    if (!section.isConnected) {
      window.removeEventListener('mygent-transfer', update)
      window.removeEventListener('focus', update)
      window.removeEventListener('mygent:language', update)
      document.removeEventListener('visibilitychange', update)
    } else if (!document.hidden) refresh().catch(error => { status.textContent = String(error.message || error) })
  }
  button('Refresh', refresh)
  button('App settings', () => request('settings'))
  const service = host === 'Android' ? button('Request Shizuku access', () => request('service')) : null
  if (service) {
    service.disabled = true
    button('Downloads', () => request('downloads'))
  }
  const cancel = button('Cancel download', async () => {
    const result = await request('cancel')
    await refresh()
    return result
  })
  cancel.hidden = true
  if (host === 'Android') {
    const heading = append(section, 'h4')
    const explanation = append(section, 'p')
    const state = append(section, 'p')
    state.setAttribute('aria-live', 'polite')
    const toggle = button('', async () => {
      if (enabled) return request('disablePeers')
      // The last link event may predate the native lease while this was off.
      if (connected) await report()
      return request('enablePeers')
    }, section)
    const battery = button('', () => request('battery'), section)
    toggle.disabled = true
    let connected = 0, renewal, enabled = false
    const report = () => request('links', {connected}).catch(error => {
      status.textContent = error.message
    })
    function presence(event) {
      const count = event.detail?.connected
      if (!Number.isInteger(count) || count < 0 || count > 8 || count === connected) return
      connected = count
      if (!count) {
        clearTimeout(renewal)
        renewal = null
      }
      report()
    }
    function renew() {
      renewal = null
      if (!connected || !section.isConnected || !enabled) return
      report()
      renewal = setTimeout(renew, 90_000)
    }
    function resume() {
      if (connected) report()
      update()
    }
    function changed() {
      // A notification action can turn this off while the page is hidden.
      refresh().catch(error => { status.textContent = error.message })
    }
    function detach() {
      clearTimeout(renewal)
      window.removeEventListener('mygent:presence', presence)
      window.removeEventListener('mygent:peer-status', changed)
      window.removeEventListener('mygent:peer-resume', resume)
      if (connected) {
        connected = 0
        report()
      }
    }
    window.addEventListener('mygent:presence', presence)
    window.addEventListener('mygent:peer-status', changed)
    window.addEventListener('mygent:peer-resume', resume)
    window.addEventListener('mygent:language', update)
    window.addEventListener('pagehide', detach, {once:true})
    renderPeers = info => {
      const t = (en, uk) => document.documentElement.lang === 'uk' ? uk : en
      enabled = !!info.peerStatus && info.peerStatus !== 'off'
      toggle.disabled = !info.peerStatus
      heading.textContent = t('Background connection', 'Фонове з’єднання')
      explanation.textContent = t(
        'Keep verified live connections running when you switch apps. Requires notifications. Android may still suspend connections. Leave battery optimization on unless links drop.',
        'Зберігайте активні з’єднання з перевіреними пристроями під час роботи в інших програмах. Потрібен дозвіл на сповіщення. Android може призупиняти зв’язок. Залиште оптимізацію батареї увімкненою, якщо зв’язок стабільний.')
      toggle.textContent = enabled ? t('Turn off', 'Вимкнути') : t('Enable in background', 'Увімкнути у фоні')
      battery.textContent = t('Battery settings', 'Налаштування батареї')
      const label = {
        off:t('Off', 'Вимкнено'),
        waiting:t('On · waiting for a live connection', 'Увімкнено · очікування з’єднання'),
        paused:t('Paused · reopen Mygent', 'Призупинено · відкрийте Mygent знову'),
        blocked:t('Allow notifications in App settings', 'Дозвольте сповіщення в налаштуваннях програми'),
        starting:t('Starting…', 'Запуск…'),
        active:t('Background service active', 'Фонова служба працює')
      }[info.peerStatus]
      state.textContent = (label || t('Unavailable', 'Недоступно')) + ' · ' +
        (info.optimized ? t('Battery optimized', 'Оптимізація батареї') : t('Doze exemption', 'Виняток для Doze'))
      if (info.peerStatus === 'active' && connected) renewal ??= setTimeout(renew, 90_000)
      else {
        clearTimeout(renewal)
        renewal = null
      }
    }
  }
  append(section, 'h4', 'Computer Use')
  append(section, 'p', (host === 'Android'
    ? 'Choose an app or screen in the system dialog.'
    : 'The screenshot includes only the visible part of Mygent.') +
    ' Hide private information first. Preview the screenshot, then save it or open it in Mygent. Sending it to a model requires separate confirmation.')
  button('Take screenshot', () => request('capture'), section)
  const label = append(section, 'label', 'Text to share via the system menu')
  const input = append(label, 'textarea')
  input.maxLength = 4000
  input.autocomplete = 'off'
  button('Share…', () => {
    if (!input.value.trim()) throw new Error('Enter text to share')
    return request('share', {text: input.value})
  }, section)
  section.append(status)
  window.addEventListener('mygent-transfer', update)
  window.addEventListener('focus', update)
  document.addEventListener('visibilitychange', update)
  update()
}
