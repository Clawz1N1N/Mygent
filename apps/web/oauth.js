import {officialPage,pairDesktop,disconnectDesktop,pairedWith} from './subscription-link.js';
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

const hfPending='mygent.hf.pkce';
const hfSite='https://clawz1n1n.github.io/Mygent/';
function hfRedirect(){
  if(!isSecureContext)throw Error();
  if(location.origin===new URL(hfSite).origin&&location.pathname.startsWith('/Mygent/'))return hfSite;
  if(location.protocol==='http:'&&['localhost','127.0.0.1'].includes(location.hostname))return location.origin+'/';
  return new URL('./',location.href).href;
}
export async function huggingFaceURL(custom=''){
  const redirect_uri=hfRedirect();
  if(!custom&&redirect_uri!==hfSite&&!(location.protocol==='http:'&&['127.0.0.1','localhost'].includes(location.hostname)))throw Error();
  if(custom&&!/^[a-zA-Z0-9_-]{5,150}$/.test(custom))throw Error();
  const client_id=custom||hfSite+'huggingface-oauth.json';
  const verifier=random(),state='hf.'+random();
  const challenge=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier));
  const target=new URL('https://huggingface.co/oauth/authorize');
  target.search=new URLSearchParams({response_type:'code',client_id,redirect_uri,scope:'openid profile inference-api',
    state,code_challenge:encode(new Uint8Array(challenge)),code_challenge_method:'S256'});
  sessionStorage.setItem(hfPending,JSON.stringify({client_id,redirect_uri,state,verifier,at:Date.now()}));
  return target.href;
}
async function exchangeHF(url){
  const data=sessionStorage.getItem(hfPending);
  sessionStorage.removeItem(hfPending);
  const saved=JSON.parse(data);
  const code=url.searchParams.get('code');
  if(!saved||saved.state!==url.searchParams.get('state')||url.searchParams.getAll('code').length!==1||
    url.searchParams.has('error')||!code||code.length>4096||saved.redirect_uri!==url.origin+url.pathname||
    !Number.isFinite(saved.at)||Date.now()-saved.at>600000||saved.at>Date.now())throw Error();
  const result=await fetch('https://huggingface.co/oauth/token',{
    method:'POST',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
    body:new URLSearchParams({grant_type:'authorization_code',client_id:saved.client_id,redirect_uri:saved.redirect_uri,
      code,code_verifier:saved.verifier}),signal:AbortSignal.timeout(30000)
  });
  if(!result.ok)throw Error();
  const {access_token,token_type}=await result.json();
  if(typeof access_token!=='string'||!access_token||access_token.length>4096||/\s/.test(access_token)||
    String(token_type).toLowerCase()!=='bearer')throw Error();
  return access_token;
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
  } else if(id==='copilot'){
    path('M4 14V9L10 5H22L28 9V14M4 16H2V21L9 26H23L30 21V16H28M8 10H14V16H8ZM18 10H24V16H18ZM12 21V22M20 21V22','currentColor',2);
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

export function initOAuth({show, connect, configure,profileLabel}) {
  const host = document.getElementById('oauthOptions');
  const install=async id=>{
    const pending=window.mygentDesktop.install(id);
    window.dispatchEvent(new Event('mygent:download'));
    return pending;
  };
  const status = document.createElement('small');
  status.setAttribute('role','status');
  function action(provider,name,description,id,label,fn) {
    const card=document.createElement('div'), copy=document.createElement('div');
    card.className='oauthCard';
    card.dataset.oauthProvider=provider;
    const title=document.createElement('b'), info=document.createElement('small');
    title.textContent=name;
    info.textContent=description;
    copy.append(title,info);
    const button = document.createElement('button');
    button.id = id;
    button.textContent = label;
    button.onclick = async () => {
      button.disabled = true;
      card.insertBefore(status,linked);
      status.textContent = 'Connecting…';
      try {
        const plugin={codex:'codex',anthropic:'claude',antigravity:'agy',copilot:'copilot'}[provider];
        if(plugin&&window.mygentDesktop){
          const {installed,version,system,disabled}=(await window.mygentDesktop.plugins())[plugin];
          if(disabled){status.textContent='Enable this provider in Plugins first.';return}
          const usingExisting=system&&(plugin==='agy'||plugin==='codex');
          if(!installed&&!usingExisting){
            if(!confirm('Install the official '+name+' plugin '+version+' privately in Mygent? The download can be several hundred MB.')){status.textContent='';return}
            status.textContent='Downloading and verifying '+name+'…';
            try{await install(plugin)}catch(e){status.textContent=/cancelled/i.test(e.message)?'Download cancelled.':'Could not install this plugin. Check the connection and free disk space.';return}
          }
        }
        await fn();
      }
      catch { status.textContent = 'Could not sign in. Check the provider and try again.'; }
      finally { button.disabled = false; }
    };
    const linked=document.createElement('div');
    linked.className='linkedAccounts';
    card.append(providerMark(provider),copy,button,linked);
    host.append(card);
    return copy;
  }
  const desktop = location.hostname === '127.0.0.1' && location.protocol === 'http:';
  async function bridge(name,data={}){
    const response=await fetch('/bridge/'+name,{method:'POST',credentials:'omit',redirect:'error',cache:'no-store',
      headers:{'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},body:JSON.stringify(data),signal:AbortSignal.timeout(185000)});
    if(!response.ok)throw Error();
    return response.json();
  }
  const desktopHelp='This browser cannot run local CLI programs. Open the installed Mygent desktop app and enable the provider in its OAuth panel.';
  function command(copy,label,id,fn){
    const button=document.createElement('button');
    button.id=id;
    button.className='providerCommand';
    button.type='button';
    button.textContent=label;
    button.onclick=async()=>{
      button.disabled=true;
      copy.parentElement.insertBefore(status,copy.parentElement.querySelector('.linkedAccounts'));
      status.textContent='Checking…';
      try{await fn()}catch(error){status.textContent=/cancelled/i.test(error.message)?'Download cancelled.':'Provider unavailable. Check sign-in and try again.'}
      finally{button.disabled=false}
    };
    copy.append(button);
  }
  function cli(provider,name,description,id,path,expected) {
    let selector;
    const paired=officialPage();
    const uk=document.documentElement.lang==='uk';
    const disconnectId=provider==='codex'?'disconnectCodex':'disconnectAgy';
    if(paired)description='Connect the installed Mygent desktop app on this computer. Start the app first, then approve access in the pairing window.';
    async function webConnect(profile){
        card.parentElement.insertBefore(status,card.parentElement.querySelector('.linkedAccounts'))
        status.textContent='Approve the connection in the desktop popup. If the popup cannot connect, start Mygent desktop first.';
        try{await pairDesktop(provider,profile)}catch(error){status.textContent=error.message;return}
        document.getElementById(disconnectId).hidden=false;
        try{await connect(provider,undefined,profile)}catch(error){status.textContent='Connected. '+error.message;return}
        status.textContent='Connected to '+(profileLabel?.(profile,provider)||name)+' through this computer.';
        window.dispatchEvent(new CustomEvent('mygent:signed-in',{detail:{provider,profile}}));
    }
    function recoverProfile(){
      status.textContent=uk?'Windows обмежила доступ до цього профілю Codex. Попередній вхід збережеться. ':'Windows blocked this Codex profile. Your existing sign-in will stay intact. '
      const add=document.getElementById('addCodexAccount')
      if(!add)return
      const recover=document.createElement('button')
      recover.type='button'
      recover.className='providerCommand'
      recover.id='recoverCodex'
      recover.textContent=uk?'Увійти в ChatGPT окремо для Mygent':'Sign in to ChatGPT privately for Mygent'
      recover.onclick=()=>add.click()
      status.append(recover)
      recover.focus()
    }
    const card=action(provider,name,description,id,uk?'Увійти':'Sign in',async()=>{
      const profile=selector?.value||'';
      if(paired)return webConnect(profile)
      const help=window.mygentDesktop?'Check the plugin and complete provider sign-in.':desktop?'Check Node.js and the official '+(provider==='codex'?'Codex':'Antigravity')+' CLI installation. Restart Mygent after installation.':desktopHelp;
      if(!desktop){status.textContent=help;return}
      status.textContent='Complete the '+name+' sign-in in your browser.';
      const response=await fetch(profile?(google?path+'/':'/bridge/profile-login/')+profile:path,{
        method:'POST', credentials:'omit', redirect:'error', cache:'no-store',
        headers:{'Content-Type':'application/json','X-Mygent-Client':'desktop-v1'},
        body:'{}', signal:AbortSignal.timeout(185000),
      });
      const info=response.ok&&await response.json();
      if(info?.code==='profile-access'&&!google)return recoverProfile()
      const signed=info?.result;
      if (signed?.login !== expected) {
        status.textContent=response.status===409?'CLI busy. Retry after the current operation.':help;
        return;
      }
      status.textContent='Loading available models…';
      try{await connect(provider,undefined,profile,signed)}catch(error){status.textContent='Signed in. '+error.message;return}
      status.textContent='Connected to '+(profileLabel?.(profile,provider)||name)+'.';
      window.dispatchEvent(new CustomEvent('mygent:signed-in',{detail:{provider,profile}}));
    });
    const google=provider==='antigravity'
    if(desktop)command(card,uk?'Використати активний акаунт':'Use signed-in account',google?'useAgyAccount':'useCodexAccount',async()=>{
      const plugin=google?'agy':'codex'
      const profile=selector?.value||''
      const local=window.mygentDesktop&&(await window.mygentDesktop.plugins())[plugin]
      if(local?.disabled){status.textContent="Enable this provider in Plugins first.";return}
      if(local&&!local.installed&&!local.system){
        if(!confirm('Install the official '+name+' plugin in Mygent?')){status.textContent='';return}
        status.textContent='Installing '+name+'…'
        await install(plugin)
      }
      const response=await bridge((google?'agy-status':'status')+(profile?'/'+profile:''))
      if(response.code==='profile-access'&&!google)return recoverProfile()
      if(response.error){status.textContent='The provider process did not respond. Check the plugin and retry.';return}
      if(response.result?.login!==expected){status.textContent='No active '+name+' account. Choose Sign in.';return}
      await connect(provider,undefined,profile,response.result)
      status.textContent='Connected to '+(profileLabel?.(profile,provider)||name)+'.'
      window.dispatchEvent(new CustomEvent('mygent:signed-in',{detail:{provider,profile}}))
    })
    if(paired){
      command(card,uk?'＋ Додати акаунт':'＋ Add account',provider+'AddWeb',()=>webConnect('web-'+crypto.randomUUID().replaceAll('-','')))
      window.addEventListener('mygent:reconnect',e=>{
        if(e.detail?.provider===provider)webConnect(e.detail.profile)
      })
      command(card,uk?'Від’єднати всі':'Disconnect all',disconnectId,()=>disconnectDesktop(provider));
      const disconnect=document.getElementById(disconnectId);
      disconnect.hidden=true;
      window.addEventListener('mygent:desktop-disconnected',e=>{
        if(e.detail!==provider)return;
        disconnect.hidden=!pairedWith(provider);
        status.textContent='Disconnected from Mygent desktop.';
      });
    }
    if(desktop)command(card,'Fetch models',provider+'Configure',async()=>{
      const count=await configure(provider,selector?.value||'');
      status.textContent=count+(count===1?' model available':' models available');
    });
    if(desktop){
      const load=document.createElement('button');
      load.textContent='Choose another CLI profile';
      load.id='discoverProfiles';
      load.onclick=async()=>{
        try{
          const profiles=(await bridge('profiles')).profiles;
          if(!Array.isArray(profiles)||!profiles.length){
            status.textContent='For multiple accounts, start the host with a profiles.json mapping of IDs to separate Codex home folders.';
            return;
          }
          selector=document.createElement('select');
          selector.setAttribute('aria-label','ChatGPT CLI profile');
          selector.add(new Option('Default profile',''));
          for(const id of profiles)if(/^[a-zA-Z0-9_-]{1,40}$/.test(id))selector.add(new Option(id,id));
          load.replaceWith(selector);
        }catch{status.textContent='Use the local subscription host with profiles.json.'}
      };
      if(window.mygentDesktop){
        selector=document.createElement('select')
        selector.setAttribute('aria-label',name+' CLI profile')
        const valid=google?/^a-[a-f0-9]{32}$/:/^p-[a-f0-9]{32}$/
        const addProfile=key=>{
          if([...selector.options].some(o=>o.value===key))return
          const label=key==='Mygent'?(uk?'Особистий акаунт':'Private account')
            :key?(uk?'Акаунт · ':'Account · ')+key.slice(2,10)
            :google?(uk?'Акаунт Google на пристрої':'Use this computer’s Google sign-in')
            :(uk?'Акаунт Codex на пристрої':'Use this computer’s Codex sign-in')
          const option=new Option(profileLabel?.(key,provider)||label,key)
          option.dataset.fallback=label
          selector.add(option)
        }
        if(!google)addProfile('Mygent')
        addProfile('')
        card.append(selector)
        if(window.mygentDesktop.createProfile){
          command(card,uk?'＋ Додати акаунт':'＋ Add account',google?'addAgyAccount':'addCodexAccount',async()=>{
            const login=document.getElementById(id)
            if(login.disabled){status.textContent='Finish the current sign-in first.';return}
            const key=await window.mygentDesktop.createProfile(provider)
            if(!valid.test(key))throw Error()
            addProfile(key)
            selector.value=key
            login.click()
          })
          bridge(google?'agy-profiles':'profiles').then(({profiles})=>{
            for(const key of profiles||[])if(valid.test(key))addProfile(key)
          }).catch(()=>{})
          window.addEventListener('mygent:accounts-changed',()=>{
            for(const option of selector.options)
              option.textContent=profileLabel?.(option.value,provider)||option.dataset.fallback
          })
        }
      }else if(!google&&!document.documentElement.hasAttribute('data-desktop-host'))card.append(load);
    }
  }
  cli('codex','ChatGPT','Sign in with ChatGPT. Each account has its own models and quota.',
    'codexLogin','/bridge/login','chatgpt');
  cli('antigravity','Google Antigravity','Sign in with Google to use your Antigravity models and quota.',
    'agyLogin','/bridge/agy-login','antigravity');
  const github=action('copilot','GitHub Copilot','Use the official Copilot SDK on this computer. GitHub plan limits and possible extra charges apply.',
    'copilotLogin','Sign in',async()=>{
      const help=desktop?'Copilot requires the optional local subscription host and GitHub SDK.':desktopHelp;
      if(!desktop){status.textContent=help;return}
      const popup=window.mygentDesktop?{close(){}}:window.open('about:blank','_blank','popup,width=560,height=760');
      if(!popup){status.textContent='Allow the GitHub sign-in window and try again.';return}
      popup.opener=null;
      try{
        const {authorize,ticket}=await bridge('copilot-login');
        const url=new URL(authorize);
        if(url.origin!=='https://github.com'||url.username||url.password||!ticket)throw Error();
        if(window.mygentDesktop)await window.mygentDesktop.github(url.href);else popup.location.replace(url.href);
        status.textContent='Finish signing in at GitHub…';
        const {result}=await bridge('copilot-finish',{ticket});
        if(result?.login!=='copilot')throw Error();
        await connect('copilot',undefined,'',result);
        status.textContent='Connected to GitHub Copilot.';
        window.dispatchEvent(new CustomEvent('mygent:signed-in',{detail:'copilot'}));
      }catch{status.textContent=help}
      finally{popup.close()}
    });
  if(desktop)command(github,'Fetch models','copilotConfigure',async()=>{
    status.textContent=(await configure('copilot'))+' models available';
  });
  action('openrouter','OpenRouter','Authorize a key for this tab. Save drafts before redirecting. Reloading clears all keys.',
    'openRouterLogin','Sign in', async () => {
      location.assign(await authorizationURL());
  });
  if(['https:','http:'].includes(location.protocol)&&isSecureContext){
    const custom=document.createElement('input');
    custom.placeholder='Optional public client ID';
    custom.setAttribute('aria-label','Hugging Face public client ID');
    custom.autocomplete='off';
    const card=action('huggingface','Hugging Face','Authorize Inference Providers in this tab. Requests can use plan credits or incur charges. Save drafts before signing in.',
      'hfLogin','Sign in',async()=>{
        try{location.assign(await huggingFaceURL(custom.value.trim()))}
        catch{status.textContent='Use a registered Hugging Face public client ID with the exact callback below.'}
      });
    const more=document.createElement('details'),title=document.createElement('summary'),info=document.createElement('small');
    title.textContent='Self-hosted OAuth settings';
    info.textContent='Public app only. Never enter a client secret. Callback '+hfRedirect();
    more.append(title,info,custom);
    card.append(more);
  }
  const claude=action('anthropic','Claude Code · CLI plugin',
    'Use your subscription inside the official Claude Code app. Sign in there with /login. Mygent receives no Claude credentials or chat transcript.',
    'claudeOpen','Open Claude Code',async()=>{
      if(!desktop){status.textContent=desktopHelp;return}
      if(!confirm('Launch the official Claude Code terminal on this computer?')){status.textContent='';return}
      const response=await bridge('claude-open');
      status.textContent=response.result?.opened?'Claude Code launched. Use /login there, then check sign-in here.':'Install the official Claude Code CLI and restart Mygent.';
    });
  if(desktop)command(claude,'Check sign-in','claudeStatus',async()=>{
    const {result}=await bridge('claude-status');
    status.textContent=result?.loggedIn?'Signed in to Claude Code'+(result.plan?' · '+result.plan:''):
      result?.loggedIn===false?'Signed out of Claude Code.':'Claude Code is unavailable. Check the installation.';
  });
  const link=document.createElement('a');
  link.textContent='Create a Claude account ↗';
  link.href='https://claude.ai/login';
  link.target='_blank';
  link.rel='noopener noreferrer';
  claude.append(link);
  host.append(status);
  const url = new URL(location.href);
  if(desktop&&url.hash==='#subscriptions')queueMicrotask(show);
  if(url.searchParams.get('state')?.startsWith('hf.')){
    history.replaceState(null,'',location.pathname);
    show();
    status.textContent='Checking Hugging Face sign-in…';
    exchangeHF(url).then(token=>{
      connect('huggingface',token);
      status.textContent='Hugging Face authorized for this tab.';
    }).catch(()=>{status.textContent='Hugging Face sign-in failed or expired. Check your public OAuth app and callback.'});
    return;
  }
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
