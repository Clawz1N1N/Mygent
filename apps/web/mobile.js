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
  let timer
  async function refresh() {
    clearTimeout(timer)
    const info = await request('probe')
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
