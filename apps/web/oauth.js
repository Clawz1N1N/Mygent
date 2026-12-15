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

export function providerMark(id) {
  const mark=document.createElement('span');
  mark.className='providerMark';
  mark.setAttribute('aria-hidden','true');
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 32 32');
  function path(d,color,width,rotate=0) {
    const part=document.createElementNS(ns,'path');
    for(const [key,value] of Object.entries({d,stroke:color,'stroke-width':width,'stroke-linecap':'round',
      'stroke-linejoin':'round',fill:'none',transform:'rotate('+rotate+' 16 16)'}))part.setAttribute(key,value);
    svg.append(part);
  }
  if(id==='codex'||id==='openai') {
    for(let i=0;i<6;i++)path('M10.7 19V10a7.6 7.6 0 0 1 14.1-3.9','currentColor',2,i*60);
    path('M10.7 13 16 10 21.3 13V19L16 22 10.7 19Z','currentColor',2);
  } else if(id==='antigravity') {
    path('M3 25Q8 25 13 10','#4285f4',4);
    path('M13 10Q16 1 19 10','#ea4335',4);
    path('M19 10L22 18','#fbbc04',4);
    path('M22 18Q25 25 29 25','#34a853',4);
  } else if(id==='openrouter') {
    path('M3 16C15 16 13 7 27 7M21 2L28 7 21 12M3 16C15 16 13 25 27 25M21 20L28 25 21 30','currentColor',3);
  } else if(id==='anthropic') {
    for(let i=0;i<12;i++)path('M16 16L15 '+(2+i%3),'#d97757',3,30*i);
  } else {
    mark.textContent=id[0].toUpperCase();
    return mark;
  }
  mark.append(svg);
  return mark;
}

export function initOAuth({show, connect, addAPI}) {
  const host = document.getElementById('oauthOptions');
  const status = document.createElement('small');
  status.setAttribute('role','status');
  function action(provider,name,description,id,label,fn) {
    const card=document.createElement('div'), copy=document.createElement('div');
    card.className='oauthCard';
    const title=document.createElement('strong'), info=document.createElement('small');
    title.textContent=name;
    info.textContent=description;
    copy.append(title,info);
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
    card.append(providerMark(provider),copy,button);
    host.append(card);
    return copy;
  }
  const desktop = location.hostname === '127.0.0.1' && location.protocol === 'http:';
  function cli(provider,name,description,id,path,expected) {
    action(provider,name,description,id,'Sign in',async()=>{
      const help='Start node tools/subscriptions.mjs with the official CLI installed and open http://127.0.0.1:17349/.';
      if(!desktop){status.textContent=help;return}
      status.textContent='Complete the '+name+' sign-in in your browser.';
      const response=await fetch(path,{
        method:'POST', credentials:'omit', redirect:'error', cache:'no-store',
        headers:{'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},
        body:'{}', signal:AbortSignal.timeout(185000),
      });
      if (!response.ok || (await response.json()).result?.login !== expected) {
        status.textContent=response.status===409?'CLI busy. Retry after the current operation.':help;
        return;
      }
      connect(provider);
      status.textContent='Connected to the default '+name+' profile.';
      window.dispatchEvent(new CustomEvent('mygent:signed-in',{detail:provider}));
    });
  }
  cli('codex','ChatGPT','Use your ChatGPT subscription through the official Codex CLI on this computer.',
    'codexLogin','/bridge/login','chatgpt');
  cli('antigravity','Google Antigravity','Use the official agy CLI with the local subscription host. Google manages your login, quota and conversation history.',
    'agyLogin','/bridge/agy-login','antigravity');
  action('openrouter','OpenRouter','Authorize a key for this tab. Save drafts before redirecting. Reloading clears all keys.',
    'openRouterLogin','Sign in', async () => {
      location.assign(await authorizationURL());
  });
  const claude=action('anthropic','Claude','Claude.ai subscriptions stay in Claude Code. Connect Mygent with a separately billed Anthropic API key.',
    'claudeAPI','Add API key',()=>{status.textContent='';addAPI('anthropic')});
  const link=document.createElement('a');
  link.textContent='Claude Code sign-in guide ↗';
  link.href='https://code.claude.com/docs/en/authentication';
  link.target='_blank';
  link.rel='noopener noreferrer';
  claude.append(link);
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
