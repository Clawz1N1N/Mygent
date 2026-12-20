// Local desktop recovery window for Windows environments where the Electron
// browser process fails at Chromium sandbox initialization. Retain the WebView2
// sandbox, and never give a website access to native objects or IPC.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using System.Collections.Generic;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed class MygentView : Form
{
    const string Origin = "http://127.0.0.1:17347";
    readonly bool test;
    readonly string token;
    readonly WebView2 view = new WebView2();
    readonly Timer monitor = new Timer { Interval = 750 };
    SiteWindow sites;
    Process host;
    bool closing;
    int result = 1;

    [DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern int SetCurrentProcessExplicitAppUserModelID(string id);

    [STAThread]
    static int Main(string[] args)
    {
        SetProcessDPIAware();
        SetCurrentProcessExplicitAppUserModelID("Mygent.Desktop");
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var window = new MygentView(args.Length == 1 && args[0] == "--self-test"))
        {
            Application.Run(window);
            return window.result;
        }
    }

    MygentView(bool selfTest)
    {
        test = selfTest;
        var bytes = new byte[32];
        using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
        token = Environment.GetEnvironmentVariable("MYGENT_READY_TOKEN") ?? BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant();
        Environment.SetEnvironmentVariable("MYGENT_READY_TOKEN",null);
        Text = "Mygent";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(400, 550);
        Size = new Size(1320, 860);
        BackColor = Color.FromArgb(27, 27, 26);
        view.Dock = DockStyle.Fill;
        view.DefaultBackgroundColor = BackColor;
        view.AllowExternalDrop = false;
        Controls.Add(view);
        if (test)
        {
            Opacity = 0;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            Location = new Point(-32000, -32000);
        }
    }

    static bool Local(string url)
    {
        Uri uri;
        return Uri.TryCreate(url, UriKind.Absolute, out uri) &&
            uri.GetLeftPart(UriPartial.Authority) == Origin && uri.UserInfo.Length == 0;
    }

    void OpenExternal(string url, bool initiated)
    {
        Uri uri;
        if (!test && initiated && Uri.TryCreate(url, UriKind.Absolute, out uri) &&
            uri.Scheme == Uri.UriSchemeHttps && uri.UserInfo.Length == 0 && uri.Host.Length > 0)
        {
            try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
            catch (System.ComponentModel.Win32Exception) { MessageBox.Show(this, "Unable to open your default browser.", Text); }
        }
    }

    async Task StartHost()
    {
        if (Environment.GetEnvironmentVariable("MYGENT_READY_PID") != null) {
            // The parent holds a private pipe open until the local service ends.
            var input = Console.OpenStandardInput();
            var lifetime = Task.Run(() => input.ReadByte()).ContinueWith(done => {
                if (!closing && IsHandleCreated) BeginInvoke((Action)(() => { if (!closing) Close(); }));
            });
            return;
        }
        var bin = Environment.GetEnvironmentVariable("MYGENT_ELECTRON");
        var script = Path.GetFullPath("apps/desktop/shell/fallback.cjs");
        if (String.IsNullOrEmpty(bin) || !Path.IsPathRooted(bin) || !File.Exists(bin) || !File.Exists(script))
            throw new InvalidOperationException("The bundled Mygent runtime is missing.");
        var start = new ProcessStartInfo(bin, "\"" + script + "\"") {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true
        };
        start.EnvironmentVariables["ELECTRON_RUN_AS_NODE"] = "1";
        start.EnvironmentVariables["MYGENT_NATIVE_TOKEN"] = token;
        start.EnvironmentVariables.Remove("NODE_OPTIONS");
        start.EnvironmentVariables.Remove("NODE_PATH");
        host = Process.Start(start);
        var signal = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        host.OutputDataReceived += (sender, e) => signal.TrySetResult(e.Data);
        host.BeginOutputReadLine();
        var ready = signal.Task;
        if (await Task.WhenAny(ready, Task.Delay(30000)) != ready || await ready != "READY")
            throw new InvalidOperationException("The Mygent local service could not start. Check port 17347 and close other Mygent windows.");
        if (closing) return;
        monitor.Tick += delegate { if (!closing && host.HasExited) Fail("The Mygent local service stopped."); };
        monitor.Start();
    }

    // Run before the app's scripts. No global session token, cross-origin
    // redirects, subframe access or general-purpose native request method.
    string Preload()
    {
        return @"(() => {
  if (window !== window.top || location.origin !== 'http://127.0.0.1:17347' ||
      !['/', '/index.html'].includes(location.pathname)) return;
  const send = window.fetch.bind(window);
  const pending = new Map();
  window.chrome.webview.addEventListener('message', ({data}) => {
    const callbacks = pending.get(data.id);
    if (!callbacks) return;
    pending.delete(data.id);
    clearTimeout(callbacks.timeout);
    if (data.error) callbacks.reject(new Error(data.error));
    else callbacks.resolve(data.result);
  });
  const browser = command => new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(new Error('Browser action timed out'));
    }, 30000);
    pending.set(id, {resolve, reject, timeout});
    window.chrome.webview.postMessage({id, command});
  });
  const invoke = async (method, arg) => {
    const response = await send('http://127.0.0.1:17347/native/' + method, {
      method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error', cache: 'no-store',
      headers: {'Content-Type':'application/json', 'X-Mygent-Client':'desktop-v1',
                'X-Mygent-Session':'" + token + @"'},
      body: JSON.stringify({arg})
    });
    if (!response.ok) throw new Error('Mygent desktop service refused ' + method);
    return response.json();
  };
  Object.defineProperty(window, 'mygentDesktop', {value: Object.freeze({
    browser,
    browserLibrary: async arg => {
      const result = await invoke('browserLibrary', arg);
      if (arg !== undefined) {
        await browser({action:'refreshLibrary'});
        window.dispatchEvent(new Event('mygent:browser-library'));
      }
      return result;
    },
    plugins: () => invoke('plugins'),
    managePlugin: arg => invoke('managePlugin', arg),
    install: arg => invoke('install', arg),
    progress: () => invoke('progress'),
    download: arg => invoke('download', arg),
    update: arg => invoke('update', arg),
    createProfile: arg => invoke('createProfile', arg),
    github: arg => invoke('github', arg)
  })});
})();";
    }

    protected override async void OnShown(EventArgs args)
    {
        base.OnShown(args);
        try
        {
            var home = Environment.GetEnvironmentVariable("MYGENT_DATA");
            if (String.IsNullOrEmpty(home) || !Path.IsPathRooted(home)) throw new InvalidOperationException("Start Mygent from its launcher.");
            await StartHost();
            if (closing) return;
            var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(home, "webview2"), null);
            if (closing) return;
            await view.EnsureCoreWebView2Async(environment);
            if (closing) return;
            var web = view.CoreWebView2;
            web.Settings.AreHostObjectsAllowed = false;
            web.Settings.IsWebMessageEnabled = true;
            web.Settings.AreDevToolsEnabled = false;
            web.Settings.IsPasswordAutosaveEnabled = false;
            web.Settings.IsGeneralAutofillEnabled = false;
            web.Settings.IsStatusBarEnabled = false;
            web.NavigationStarting += (sender, e) => {
                e.Cancel = !Local(e.Uri);
                if (e.Cancel) OpenExternal(e.Uri, e.IsUserInitiated && !e.IsRedirected);
            };
            web.FrameNavigationStarting += (sender, e) => e.Cancel = true;
            web.NewWindowRequested += (sender, e) => {
                e.Handled = true;
                OpenExternal(e.Uri, e.IsUserInitiated);
            };
            web.PermissionRequested += (sender, e) => {
                if (!Local(e.Uri) || (e.PermissionKind != CoreWebView2PermissionKind.Microphone &&
                    e.PermissionKind != CoreWebView2PermissionKind.Notifications))
                    e.State = CoreWebView2PermissionState.Deny;
            };
            web.NavigationCompleted += Loaded;
            web.WebMessageReceived += BrowserMessage;
            await web.AddScriptToExecuteOnDocumentCreatedAsync(Preload());
            if (closing) return;
            web.Navigate(Origin + "/");
        }
        catch (WebView2RuntimeNotFoundException) { Fail("Install the Microsoft Edge WebView2 Runtime to run Mygent on this PC."); }
        catch (Exception ex) { Fail(ex.Message); }
    }

    async void BrowserMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (closing || !Local(e.Source) || e.Source != view.CoreWebView2.Source) return;
        var path = new Uri(e.Source).AbsolutePath;
        if (path != "/" && path != "/index.html") return;
        var json = new JavaScriptSerializer { MaxJsonLength = 65536, RecursionLimit = 8 };
        Guid id;
        Dictionary<string, object> cmd;
        try
        {
            var message = json.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson);
            if (!Guid.TryParse(message["id"] as string, out id)) return;
            cmd = (Dictionary<string, object>)message["command"];
        }
        catch { return; }
        object response;
        try
        {
            if (sites == null) sites = new SiteWindow(test, Icon, token, async delegate {
                if (closing || !Local(view.CoreWebView2.Source)) return;
                Activate();
                await view.CoreWebView2.ExecuteScriptAsync("window.dispatchEvent(new Event('mygent:browser-task'))");
            }, async delegate {
                if (!closing && Local(view.CoreWebView2.Source))
                    await view.CoreWebView2.ExecuteScriptAsync("window.dispatchEvent(new Event('mygent:browser-library'))");
            });
            var result = await sites.Run(cmd);
            response = new { id, result };
        }
        catch (Exception ex) { response = new { id, error = ex.Message }; }
        if (!closing && Local(view.CoreWebView2.Source))
            view.CoreWebView2.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(response));
    }

    async void Loaded(object sender, CoreWebView2NavigationCompletedEventArgs args)
    {
        if (closing || args.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
        if (!args.IsSuccess || !Local(view.Source.AbsoluteUri)) { Fail("Unable to load the Mygent window."); return; }
        if (!test) { result = 0; return; }
        try
        {
            for (int attempt = 0; attempt < 100 && !closing; attempt++)
            {
                if (await view.CoreWebView2.ExecuteScriptAsync("typeof window.mygentDesktop?.plugins === 'function' && typeof document.getElementById('composer')?.onsubmit === 'function'") == "true")
                {
                    var fixture = Environment.GetEnvironmentVariable("MYGENT_WEBVIEW_FIXTURE");
                    if (!String.IsNullOrEmpty(fixture)) await TestBrowser(fixture);
                    if (Environment.GetEnvironmentVariable("MYGENT_CHECK_ACCOUNTS") == "1") await TestAccounts();
                    result = 0;
                    Console.WriteLine("Mygent WebView2 composer ready");
                    BeginInvoke(new Action(Close));
                    return;
                }
                await Task.Delay(100);
            }
            Fail("The Mygent composer did not initialize.");
        }
        catch (Exception ex) { Fail(ex.Message); }
    }

    // Opt-in only, for the hidden self-test on a machine with live subscriptions.
    // Never start a login flow, submit chat messages or log the account names.
    async Task TestAccounts()
    {
        await view.CoreWebView2.ExecuteScriptAsync(@"document.querySelector('#models').click();
          document.querySelector('[data-tab=oauth]').click();
          document.querySelector('[data-oauth-provider=codex] select').value='';");
        foreach (string provider in new [] { "antigravity", "codex" })
        {
            string id = provider == "codex" ? "useCodexAccount" : "useAgyAccount";
            var ready = await view.CoreWebView2.ExecuteScriptAsync("document.getElementById('" + id + "').click(); true");
            if (ready != "true") throw new Exception("Missing account action for " + provider);
            int count = 0;
            for (int i = 0; i < 900; i++)
            {
                await Task.Delay(100);
                var state = await view.CoreWebView2.ExecuteScriptAsync(@"(()=>{
                  const card=document.querySelector('[data-oauth-provider=" + provider + @"]');
                  if(document.getElementById('" + id + @"').disabled)return -1;
                  if(!card.querySelector('[role=status]')?.textContent.startsWith('Connected to '))return 0;
                  return card.querySelectorAll('.subscriptionModel').length;
                })()");
                if (Int32.TryParse(state, out count) && count >= 0) break;
            }
            if (count <= 0) {
                string state = await view.CoreWebView2.ExecuteScriptAsync(@"(()=>{
                  const card=document.querySelector('[data-oauth-provider=" + provider + @"]');
                  const status=card.querySelector('[role=status]')?.textContent||'';
                  return ['Checking','Connected','No active','Provider unavailable','Installing','Download cancelled','Windows','The provider process'].find(prefix=>status.startsWith(prefix))||'Unknown';
                })()");
                throw new Exception("Live account check failed for " + provider + " at " + state);
            }
            Console.WriteLine(provider + " signed-in account, models: " + count);
        }
    }

    async Task TestBrowser(string fixture)
    {
        Uri uri;
        if (!Uri.TryCreate(fixture, UriKind.Absolute, out uri) || uri.Scheme != "http" ||
            uri.Host != "127.0.0.1" || uri.Port == 17347 || uri.Port == 17349)
            throw new InvalidOperationException("Expected a loopback fixture.");
        string script = @"(async()=>{
          const call=(action,args={})=>window.mygentDesktop.browser({action,...args})
          const check=(v,name)=>{if(!v)throw Error(name)}
          await document.querySelector('#browser').onclick()
          const wait=async(condition,name)=>{
            for(let i=0;i<100;i++){
              if(await condition())return
              await new Promise(resolve=>setTimeout(resolve,50))
            }
            throw Error(name)
          }
          await wait(async()=> (await call('status')).paused,'sidebar launch')
          check(!document.querySelector('#browserPanel').open,'sidebar should open the native browser')
          await call('stop')
          try{await call('open',{url:'http://127.0.0.1:17347/'})}catch{}
          check(!(await call('status')).open,'private origin')
          await call('open',{url:" + new JavaScriptSerializer().Serialize(fixture) + @"})
          const first=await call('snapshot')
          check(first.granted&&!first.visible&&first.title==='Fixture','first view')
          check(first.text.includes('Guest isolated'),'guest privileges')
          await call('type',{target:first.controls.find(x=>x.kind==='type').id,text:'Mygent'})
          const second=await call('snapshot')
          let stale=false
          try{await call('click',{target:first.controls.find(x=>x.label==='Run').id})}catch{stale=true}
          check(stale,'expired control')
          await call('click',{target:second.controls.find(x=>x.label==='Run').id})
          check((await call('snapshot')).text.includes('Done Mygent'),'site changed')
          check((await call('show')).visible,'show')
          await new Promise(resolve=>{window.__continueTest=resolve;window.__mygentTest='personal'})
          await call('pause')
          let paused=false
          try{await call('snapshot')}catch{paused=true}
          check(paused,'private pause')
          await call('resume')
          await call('pause')
          window.__mygentTest='handoff'
          await wait(()=>document.querySelector('#browserPanel').open,'Ask Mygent task dialog')
          check((await call('status')).granted,'site handed over')
          document.querySelector('#browserPanel').close()
          await call('stop')
          await document.querySelector('#plugins').onclick()
          await wait(()=>document.querySelectorAll('.providerPackages .registry-actions').length===4,'provider package inventory')
          document.querySelector('#back').click()
          window.__mygentTest='OK'
        })().catch(e=>window.__mygentTest=e.message)";
        await view.CoreWebView2.ExecuteScriptAsync(script);
        for (int i = 0; i < 400; i++)
        {
            await Task.Delay(100);
            string state = await view.CoreWebView2.ExecuteScriptAsync("window.__mygentTest");
            if (state == "null") continue;
            if (state == "\"handoff\"")
            {
                await view.CoreWebView2.ExecuteScriptAsync("delete window.__mygentTest");
                sites.CheckHandoff();
                continue;
            }
            if (state == "\"personal\"")
            {
                await sites.CheckPersonalTab();
                await view.CoreWebView2.ExecuteScriptAsync("delete window.__mygentTest;window.__continueTest()");
                continue;
            }
            if (state != "\"OK\"") throw new Exception("Browser test failed " + state);
            Console.WriteLine("Mygent WebView2 guest browser passed");
            return;
        }
        throw new TimeoutException("Browser test timed out");
    }

    void Fail(string message)
    {
        if (closing) return;
        result = 1;
        if (test) Console.Error.WriteLine(message);
        else MessageBox.Show(this, message, "Mygent", MessageBoxButtons.OK, MessageBoxIcon.Error);
        Close();
    }

    protected override void OnFormClosed(FormClosedEventArgs args)
    {
        closing = true;
        monitor.Dispose();
        if (sites != null) sites.Dispose();
        if (host != null)
        {
            try
            {
                if (!host.HasExited) { host.Kill(); host.WaitForExit(3000); }
            }
            catch (InvalidOperationException) { }
            finally { host.Dispose(); }
        }
        base.OnFormClosed(args);
    }
}
