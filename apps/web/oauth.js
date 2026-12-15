// OpenRouter is a public client. Only the short-lived PKCE verifier lives in
// sessionStorage. The resulting key follows the same memory-only path as BYOK.
const pending = 'mygent.openrouter.pkce';
const encode = bytes => btoa(String.fromCharCode(...bytes))
  .replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '');
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));

export async function authorizationURL() {
  if (!isSecureContext || !['https:', 'http:'].includes(location.protocol)) {
    throw Error('Open Mygent over HTTPS or loopback HTTP to sign in.');
  }
  const verifier = random(), state = random();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const callback = new URL(location.pathname, location.origin);
  callback.searchParams.set('mygent_login', state);
  const target = new URL('https://openrouter.ai/auth');
  target.search = new URLSearchParams({callback_url:callback.href, code_challenge:encode(new Uint8Array(digest)),
    code_challenge_method:'S256'});
  sessionStorage.setItem(pending, JSON.stringify({verifier, state, at:Date.now()}));
  return target.href;
}

async function exchange(url) {
  const saved = JSON.parse(sessionStorage.getItem(pending));
  sessionStorage.removeItem(pending);
  const code = url.searchParams.get('code');
  if (!saved || saved.state !== url.searchParams.get('mygent_login') || !code || code.length > 4096
      || Date.now() - saved.at > 600000 || Date.now() < saved.at) throw Error();
  const response = await fetch('https://openrouter.ai/api/v1/auth/keys', {
    method:'POST', credentials:'omit', redirect:'error', cache:'no-store', referrerPolicy:'no-referrer',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({code, code_verifier:saved.verifier, code_challenge_method:'S256'}),
    signal:AbortSignal.timeout(30000),
  });
  if (!response.ok) throw Error();
  const {key} = await response.json();
  if (typeof key !== 'string' || !key || key.length > 4096 || /\s/.test(key)) throw Error();
  return key;
}

export function initOAuth({show, connect}) {
  const host = document.getElementById('oauthOptions');
  const status = document.createElement('small');
  status.setAttribute('role','status');
  function action(id, label, fn) {
    const button = document.createElement('button');
    button.id = id;
    button.textContent = label;
    button.onclick = async () => {
      button.disabled = true;
      status.textContent = 'Connecting…';
      try { await fn(); }
      catch { status.textContent = 'Could not sign in. Check the provider and try again.'; }
      finally { button.disabled = false; }
    };
    host.append(button);
  }
  action('openRouterLogin','Sign in with OpenRouter', async () => {
    location.assign(await authorizationURL());
  });
  const info = document.createElement('small');
  info.textContent = 'OpenRouter redirects this tab for approval. Save any draft first. Keys in memory expire on reload.';
  host.append(info);
  const desktop = location.hostname === '127.0.0.1' && location.protocol === 'http:';
  action('codexLogin','Sign in with ChatGPT via Codex CLI', async () => {
    if (!desktop) {
      status.textContent = 'Open the desktop Codex host on this computer to sign in with ChatGPT.';
      return;
    }
    status.textContent = 'Complete the Codex sign-in in your browser. Mygent never receives your ChatGPT password.';
    const response = await fetch('/bridge/login', {
      method:'POST', credentials:'omit', redirect:'error', cache:'no-store',
      headers:{'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},
      body:'{}', signal:AbortSignal.timeout(185000),
    });
    if (!response.ok || (await response.json()).result?.login !== 'chatgpt') throw Error();
    connect('codex');
    status.textContent = 'Connected to the default Codex profile.';
  });
  host.append(status);
  const url = new URL(location.href);
  if (!url.searchParams.has('mygent_login')) return;
  history.replaceState(null, '', location.pathname);
  show();
  status.textContent = 'Checking OpenRouter sign-in…';
  exchange(url).then(key => {
    connect('openrouter',key);
    status.textContent = 'Connected to OpenRouter for this tab.';
  }).catch(() => {
    status.textContent = 'Sign-in cancelled or expired. Try again from the OAuth tab.';
  });
}
