// Guest windows have their own WebView2 environment. Only the main tab
// accepts site operations and only for the origin the user handed over.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Map = System.Collections.Generic.Dictionary<string,object>;

sealed class SiteWindow : Form
{
    readonly TabControl tabs = new TabControl { Dock = DockStyle.Fill, Padding = new Point(15, 8) };
    readonly ToolStrip strip = new ToolStrip { GripStyle = ToolStripGripStyle.Hidden, Padding = new Padding(6, 7, 6, 7) };
    readonly ToolStripTextBox address = new ToolStripTextBox { AutoSize = false, Width = 450, BorderStyle = BorderStyle.FixedSingle };
    readonly ToolStripButton back, next, reload, ask, close, home, star;
    readonly ToolStrip shortcuts = new ToolStrip { GripStyle = ToolStripGripStyle.Hidden };
    readonly ToolStripDropDownButton tools = new ToolStripDropDownButton("Tools");
    readonly ToolStripMenuItem autofill = new ToolStripMenuItem("Password saving and autofill · personal tabs");
    readonly ToolStripMenuItem shield = new ToolStripMenuItem("Block common ad hosts") { Checked = true, CheckOnClick = true };
    readonly string sessionKey;
    readonly Func<Task> changed;
    readonly Dictionary<string,string> engines = new Dictionary<string,string> {
        {"duckduckgo","https://duckduckgo.com/?q="},{"google","https://www.google.com/search?q="},
        {"bing","https://www.bing.com/search?q="},{"ecosia","https://www.ecosia.org/search?q="},
        {"brave","https://search.brave.com/search?q="}
    };
    string engine = "duckduckgo", bar = "home";
    bool saving;
    List<Map> links = new List<Map>();
    readonly ToolStripStatusLabel note = new ToolStripStatusLabel();
    readonly Func<Task> assist;
    readonly JavaScriptSerializer json = new JavaScriptSerializer {MaxJsonLength = 12000000};
    readonly string script = File.ReadAllText("tools/browser-extension/page.js");
    CoreWebView2Environment environment, personalEnvironment;
    bool busy, paused = true;
    int revision;
    string origin = "", token = "";
    const string Manual = "Manual control. Sign in privately, then choose Ask Mygent.";
    const string Agent = "Agent tab · View only. Take control to interact, or open a personal tab.";

    public SiteWindow(bool test, Icon icon, string session, Func<Task> callback, Func<Task> notify)
    {
        sessionKey = session;
        changed = notify;
        assist = callback;
        Text = "Mygent Browser";
        Icon = icon;
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1160, 780);
        MinimumSize = new Size(635, 440);
        Font = new Font("Segoe UI", 10f);
        if (test) {
            StartPosition = FormStartPosition.Manual;
            Location = new Point(-32000,-32000);
            Opacity = 0;
            ShowInTaskbar = false;
        }
        var status = new StatusStrip();
        status.Items.Add(note);
        Controls.Add(tabs);
        Controls.Add(shortcuts);
        Controls.Add(strip);
        Controls.Add(status);
        strip.Font = Font;
        back = Button("←", "Back", delegate { ActiveView.GoBack(); });
        next = Button("→", "Forward", delegate { ActiveView.GoForward(); });
        reload = Button("↻", "Reload", delegate { ActiveView.Reload(); });
        home = Button("⌂", "Home", delegate { ActiveView.CoreWebView2.Navigate("about:blank"); });
        strip.Items.Add(address);
        address.AccessibleName = "Website address";
        address.KeyDown += (s,e) => {
            if (e.KeyCode == Keys.Enter) { e.SuppressKeyPress = true; Visit(); }
        };
        Button("Go", "Open address", delegate { Visit(); });
        star = Button("☆","Toggle bookmark",async delegate { await ToggleBookmark(); });
        Button("+", "New personal tab", async delegate { await NewPersonal(); });
        close = Button("×", "Close personal tab", delegate { ClosePersonal(); });
        ask = Button("Ask Mygent", "Transfer control of this tab", async delegate {
            if (!paused) { SetMode(true); return; }
            string site = GuestOrigin();
            if (site == "") { note.Text = "Enter a valid site first."; return; }
            SetMode(false);
            Hide();
            try { await assist(); }
            catch { SetMode(true); Show(); note.Text = "Could not start a browser task."; }
        });
        strip.Items.Add(tools);
        tools.DropDownItems.Add("Find on page",null,async delegate { await PageTool(false); });
        tools.DropDownItems.Add("Save code as text",null,async delegate { await PageTool(true); });
        tools.DropDownItems.Add("Developer tools",null,delegate {
            if (address.Enabled) ActiveView.CoreWebView2.OpenDevToolsWindow();
        });
        tools.DropDownItems.Add(shield);
        tools.DropDownItems.Add(autofill);
        autofill.Click += delegate {
            if (ActiveView == null || ActiveView == Primary) return;
            var settings = ActiveView.CoreWebView2.Settings;
            settings.IsPasswordAutosaveEnabled = settings.IsGeneralAutofillEnabled = !autofill.Checked;
            UpdateBar();
        };
        var modes = new ToolStripMenuItem("Bookmarks bar");
        foreach (string mode in new []{"home","always","never"}) {
            string selected = mode;
            modes.DropDownItems.Add(mode == "home" ? "Home only" : mode == "always" ? "All pages" : "Hidden",
                null,async delegate { await Library(true,engine,selected,links); });
        }
        tools.DropDownItems.Add(modes);
        strip.Resize += delegate { address.Width = Math.Max(95, strip.Width - 555); };
        tabs.SelectedIndexChanged += delegate { UpdateBar(); };
        FormClosing += (s,e) => {
            if (e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); }
        };
        UpdateBar();
    }

    // Communicate with the same local library as Chromium using an authenticated
    // loopback request. No guest WebView receives this key or a native bridge.
    async Task Library(bool save, string provider, string layout, List<Map> items)
    {
        if (saving) return;
        saving = true;
        try {
            const string host = "http://127.0.0.1:17347";
            var request = (HttpWebRequest)WebRequest.Create(host + "/native/browserLibrary");
            request.Proxy = null;
            request.AllowAutoRedirect = false;
            request.Method = "POST";
            request.ContentType = "application/json";
            request.Headers["Origin"] = host;
            request.Headers["X-Mygent-Client"] = "desktop-v1";
            request.Headers["X-Mygent-Session"] = sessionKey;
            byte[] data = Encoding.UTF8.GetBytes(save ? json.Serialize(new {
                arg = new {bookmarks = items, engine = provider, bar = layout}
            }) : "{}");
            request.ContentLength = data.Length;
            using (var output = await request.GetRequestStreamAsync()) await output.WriteAsync(data,0,data.Length);
            Map state;
            using (var result = await request.GetResponseAsync())
            using (var reader = new StreamReader(result.GetResponseStream()))
                state = json.Deserialize<Map>(await reader.ReadToEndAsync());
            var list = new List<Map>();
            foreach (Map link in (System.Collections.IEnumerable)state["bookmarks"]) list.Add(link);
            engine = (string)state["engine"];
            bar = (string)state["bar"];
            links = list;
            RenderBookmarks();
            UpdateBar();
            if (save) await changed();
        }
        catch { note.Text = "Could not update this browser library. Check the address or profile."; }
        finally { saving = false; }
    }
    async Task ToggleBookmark()
    {
        var web = ActiveView.CoreWebView2;
        if (!address.Enabled || !Allowed(web.Source)) return;
        var url = new Uri(web.Source).GetLeftPart(UriPartial.Query);
        var items = new List<Map>(links);
        if (items.RemoveAll(b => (string)b["url"] == url) == 0)
            items.Add(new Map{{"url",url},{"title",web.DocumentTitle ?? ""}});
        await Library(true,engine,bar,items);
    }
    void RenderBookmarks()
    {
        while (shortcuts.Items.Count > 0) {
            var old = shortcuts.Items[0]; shortcuts.Items.RemoveAt(0); old.Dispose();
        }
        foreach (Map b in links) {
            string url = (string)b["url"];
            string title = (string)b["title"];
            var entry = new ToolStripButton(title.Substring(0,Math.Min(28,title.Length)).Replace("&","&&")) {ToolTipText=url};
            entry.Click += delegate { if (address.Enabled && Allowed(url)) ActiveView.CoreWebView2.Navigate(url); };
            shortcuts.Items.Add(entry);
        }
    }
    void HomePage(TabPage tab)
    {
        var panel = new FlowLayoutPanel { Name="Home", Dock=DockStyle.Fill, AutoScroll=true,
            Padding=new Padding(32), BackColor=Color.FromArgb(27,27,28), ForeColor=Color.White };
        var brand = new Label {Text="Mygent",AutoSize=true,Font=new Font("Segoe UI",22,FontStyle.Bold),Margin=new Padding(4,10,4,20)};
        panel.Controls.Add(brand);
        panel.SetFlowBreak(brand,true);
        var provider = new ComboBox {DropDownStyle=ComboBoxStyle.DropDownList,Width=128};
        foreach (string key in engines.Keys) provider.Items.Add(key);
        provider.SelectedItem = engine;
        provider.SelectedIndexChanged += async delegate {await Library(true,(string)provider.SelectedItem,bar,links);};
        var search = new TextBox { Width=330,AccessibleName="Search or enter address" };
        var go = new Button {Text="Search",AutoSize=true,ForeColor=Color.Black,BackColor=Color.White};
        go.Click += delegate {address.Text=search.Text;Visit();};
        search.KeyDown += (s,e) => {if(e.KeyCode==Keys.Enter){e.SuppressKeyPress=true;go.PerformClick();}};
        panel.Controls.Add(provider);panel.Controls.Add(search);panel.Controls.Add(go);panel.SetFlowBreak(go,true);
        var heading = new Label {Text=links.Count==0?"Use the star to bookmark a site.":"Bookmarks",AutoSize=true,Margin=new Padding(4,24,4,12)};
        panel.Controls.Add(heading);panel.SetFlowBreak(heading,true);
        foreach (Map b in links) {
            string url=(string)b["url"];
            var link = new Button {Text=(string)b["title"],Width=176,Height=46,FlatStyle=FlatStyle.Flat,UseMnemonic=false,AutoEllipsis=true};
            link.Click += delegate {if(address.Enabled && Allowed(url)) ActiveView.CoreWebView2.Navigate(url);};
            panel.Controls.Add(link);
        }
        tab.Controls.Add(panel);
        panel.BringToFront();
    }
    async Task PageTool(bool save)
    {
        if (!address.Enabled || !Allowed(ActiveView.CoreWebView2.Source)) return;
        var item = ActiveView;
        var web = item.CoreWebView2;
        string url = web.Source;
        try {
            if (!save) {
                using (var box = new Form {Text="Find on page",Size=new Size(440,118),StartPosition=FormStartPosition.CenterParent}) {
                    var text=new TextBox {Dock=DockStyle.Top,Font=Font};
                    var find=new Button {Dock=DockStyle.Bottom,Text="Find next",DialogResult=DialogResult.OK};
                    box.Controls.Add(text);box.Controls.Add(find);box.AcceptButton=find;
                    while (box.ShowDialog(this)==DialogResult.OK && text.Text.Length>0 && item==ActiveView && item.Enabled && web.Source==url)
                        box.Text=await web.ExecuteScriptAsync("window.find("+json.Serialize(text.Text)+",false,false,true)")=="true"?"Match found":"No match";
                }
                return;
            }
            using (var picker=new SaveFileDialog {Filter="HTML source text|*.txt",FileName="Mygent-page.html.txt"}) {
                if (picker.ShowDialog(this)!=DialogResult.OK || !picker.FileName.EndsWith(".txt",StringComparison.OrdinalIgnoreCase)) return;
                if (item!=ActiveView || !item.Enabled || web.Source!=url) return;
                var source=json.Deserialize<string>(await web.ExecuteScriptAsync("document.documentElement.outerHTML.slice(0,10000001)"));
                if (source.Length>10000000 || item!=ActiveView || !item.Enabled || web.Source!=url) throw new InvalidOperationException();
                using (var stream=new FileStream(picker.FileName,FileMode.CreateNew,FileAccess.Write))
                using (var writer=new StreamWriter(stream)) await writer.WriteAsync(source);
            }
        } catch { note.Text="Could not complete the page action. For saving, choose a new file."; }
    }

    ToolStripButton Button(string text, string description, EventHandler action)
    {
        var button = new ToolStripButton(text) { ToolTipText = description, Padding = new Padding(5, 2, 5, 2) };
        button.Click += action;
        strip.Items.Add(button);
        return button;
    }

    WebView2 ActiveView { get { return tabs.SelectedTab == null ? null : tabs.SelectedTab.Tag as WebView2; } }
    WebView2 Primary { get { return tabs.TabCount == 0 ? null : tabs.TabPages[0].Tag as WebView2; } }
    static bool Allowed(string raw)
    {
        Uri uri;
        return Uri.TryCreate(raw,UriKind.Absolute,out uri) && uri.Host.Length > 0 && uri.UserInfo.Length == 0 &&
            uri.Port != 17347 && uri.Port != 17349 &&
            (uri.Scheme == "https" || (uri.Scheme == "http" && uri.IsLoopback));
    }
    string GuestOrigin()
    {
        var web = Primary == null ? null : Primary.CoreWebView2;
        if (web == null || !Allowed(web.Source)) return "";
        return new Uri(web.Source).GetLeftPart(UriPartial.Authority);
    }
    void SetMode(bool manual)
    {
        revision++;
        paused = manual;
        token = "";
        origin = manual ? "" : GuestOrigin();
        Primary.Enabled = manual;
        Primary.TabStop = manual;
        Primary.CoreWebView2.Settings.AreDevToolsEnabled = manual;
        tabs.SelectedIndex = 0;
        UpdateBar();
    }
    void UpdateBar()
    {
        var item = ActiveView;
        var web = item == null ? null : item.CoreWebView2;
        bool primary = item == Primary;
        bool interact = web != null && (!primary || paused);
        back.Enabled = interact && web.CanGoBack;
        next.Enabled = interact && web.CanGoForward;
        address.Enabled = reload.Enabled = interact;
        home.Enabled = tools.Enabled = interact;
        star.Enabled = interact && Allowed(web.Source);
        star.Text = star.Enabled && links.Exists(b=>(string)b["url"]==new Uri(web.Source).GetLeftPart(UriPartial.Query))?"★":"☆";
        bool blank = interact && (String.IsNullOrEmpty(web.Source)||web.Source=="about:blank");
        shortcuts.Visible = links.Count>0 && (bar=="always"||bar=="home"&&blank);
        shortcuts.Enabled = interact;
        autofill.Enabled = interact && !primary;
        autofill.Checked = autofill.Enabled && web.Settings.IsPasswordAutosaveEnabled && web.Settings.IsGeneralAutofillEnabled;
        if (tabs.SelectedTab!=null) {
            var old=tabs.SelectedTab.Controls["Home"];
            if(old!=null)old.Dispose();
            if(blank)HomePage(tabs.SelectedTab);
        }
        close.Enabled = web != null && !primary;
        ask.Enabled = web != null && primary;
        ask.Text = paused ? "Ask Mygent" : "Take control";
        note.Text = primary ? (paused ? Manual : Agent) : "Personal tab · Only you can interact with this page.";
        address.Text = web == null || web.Source == "about:blank" ? "" : web.Source;
    }
    void Visit()
    {
        if (!address.Enabled || ActiveView == null) return;
        var value = address.Text.Trim();
        if (value.Length==0||value.Length>8192)return;
        if (!value.Contains("://")) {
            if(value.StartsWith("localhost:")||value.StartsWith("127.0.0.1:")||value.StartsWith("[::1]:")) value="http://"+value;
            else if(value.Contains(" ")||!value.Contains("."))value=engines[engine]+Uri.EscapeDataString(value);
            else value = "https://" + value;
        }
        if (!Allowed(value)) { note.Text = "Use HTTPS or a loopback HTTP test site."; return; }
        ActiveView.CoreWebView2.Navigate(new Uri(value).AbsoluteUri);
    }
    async Task AddTab()
    {
        if (tabs.TabCount >= 12) throw new InvalidOperationException("Close a personal tab first.");
        if (environment == null) environment = await CoreWebView2Environment.CreateAsync(null,
            Path.Combine(Environment.GetEnvironmentVariable("MYGENT_DATA"), "webview2-sites"), null);
        bool primary = tabs.TabCount == 0;
        if(primary)await Library(false,engine,bar,links);
        if(!primary && personalEnvironment==null)personalEnvironment=await CoreWebView2Environment.CreateAsync(null,
            Path.Combine(Environment.GetEnvironmentVariable("MYGENT_DATA"),"webview2-personal"),null);
        var tabEnvironment = primary?environment:personalEnvironment;
        var view = new WebView2 { Dock = DockStyle.Fill, AllowExternalDrop = false };
        var tab = new TabPage(primary ? "Mygent" : "New tab") { Tag = view };
        tab.Controls.Add(view);
        tabs.TabPages.Add(tab);
        tabs.SelectedTab = tab;
        try {
            await view.EnsureCoreWebView2Async(tabEnvironment);
            var web = view.CoreWebView2;
            web.Settings.IsWebMessageEnabled = false;
            web.Settings.AreHostObjectsAllowed = false;
            web.Settings.AreDevToolsEnabled = !primary||paused;
            if(primary || tabs.TabCount==2){
                web.Settings.IsPasswordAutosaveEnabled = false;
                web.Settings.IsGeneralAutofillEnabled = false;
            }
            web.Settings.AreDefaultContextMenusEnabled = false;
            web.Settings.AreDefaultScriptDialogsEnabled = false;
            web.Settings.AreBrowserAcceleratorKeysEnabled = false;
            web.NewWindowRequested += (s,e) => e.Handled = true;
            web.PermissionRequested += (s,e) => e.State = CoreWebView2PermissionState.Deny;
            web.DownloadStarting += (s,e) => e.Cancel = true;
            web.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
            web.WebResourceRequested += (s,e) => {
                Uri uri;
                if (Uri.TryCreate(e.Request.Uri,UriKind.Absolute,out uri) && (uri.Port == 17347 || uri.Port == 17349 ||
                    shield.Checked && e.ResourceContext!=CoreWebView2WebResourceContext.Document && AdHost(uri.Host)))
                    e.Response = tabEnvironment.CreateWebResourceResponse(null,403,"Forbidden","");
            };
            web.NavigationStarting += (s,e) => {
                if (!Allowed(e.Uri) && e.Uri != "about:blank") e.Cancel = true;
                if (primary) { revision++; token = ""; }
            };
            web.NavigationCompleted += delegate { if (view == ActiveView) UpdateBar(); };
            web.HistoryChanged += delegate { if (view == ActiveView) UpdateBar(); };
            web.DocumentTitleChanged += delegate {
                string title = web.DocumentTitle;
                if (!String.IsNullOrWhiteSpace(title))
                    tab.Text = (primary ? "Mygent · " : "") + title.Substring(0, Math.Min(title.Length,24)).Replace("&","&&");
            };
            UpdateBar();
            address.Focus();
        }
        catch {
            tabs.TabPages.Remove(tab);
            tab.Dispose();
            throw;
        }
    }
    async Task NewPersonal()
    {
        if (busy) return;
        busy = true;
        try { await AddTab(); }
        catch (Exception ex) { note.Text = ex.Message; }
        finally { busy = false; }
    }
    static bool AdHost(string host)
    {
        foreach(var root in adHosts)if(host.Equals(root,StringComparison.OrdinalIgnoreCase)||
            host.EndsWith("."+root,StringComparison.OrdinalIgnoreCase))return true;
        return false;
    }
    static readonly string[] adHosts={"doubleclick.net","googlesyndication.com","googleadservices.com","googletagservices.com",
        "adnxs.com","adsrvr.org","taboola.com","outbrain.com","pubmatic.com","rubiconproject.com","openx.net",
        "amazon-adsystem.com","ads-twitter.com","advertising.com","criteo.com","criteo.net","adform.net",
        "adroll.com","adtechus.com","adzerk.net","casalemedia.com","demdex.net","moatads.com","smartadserver.com",
        "scorecardresearch.com","quantserve.com","yieldmo.com","teads.tv","ads.linkedin.com","ads.yahoo.com"};
    void ClosePersonal()
    {
        if (busy || tabs.SelectedIndex < 1) return;
        var tab = tabs.SelectedTab;
        tabs.TabPages.Remove(tab);
        tab.Dispose();
        UpdateBar();
    }
    public async Task CheckPersonalTab()
    {
        await AddTab();
        var personal = ActiveView;
        if (personal == Primary || !personal.Enabled || Primary.Enabled)
            throw new InvalidOperationException("Expected an editable personal tab and a read-only agent tab.");
        if (tabs.SelectedTab.Controls["Home"] == null || !autofill.Enabled)
            throw new InvalidOperationException("Expected a personal start page and manual-only settings.");
        autofill.PerformClick();
        if (!personal.CoreWebView2.Settings.IsGeneralAutofillEnabled || Primary.CoreWebView2.Settings.IsGeneralAutofillEnabled ||
            Primary.CoreWebView2.Settings.IsPasswordAutosaveEnabled)
            throw new InvalidOperationException("Personal autofill leaked to the agent profile.");
        autofill.PerformClick();
        if (links.Count == 0 && engine == "duckduckgo" && bar == "home") {
            var item = new Map {{"url","https://example.org/guide"},{"title","Guide"}};
            await Library(true,"brave","always",new List<Map>{item});
            await Library(false,engine,bar,links);
            if (engine!="brave" || shortcuts.Items.Count!=1 || bar!="always")
                throw new InvalidOperationException("Browser library round trip failed.");
            await Library(true,"duckduckgo","home",new List<Map>());
        }
        var snapshot = (Map)await Run(new Map {{"action", "snapshot"}});
        if (ActiveView != personal || (bool)snapshot["visible"] || (string)snapshot["title"] != "Fixture")
            throw new InvalidOperationException("Background task must stay on the agent tab.");
        ClosePersonal();
    }

    public void CheckHandoff()
    {
        if (!paused || !ask.Enabled || Primary != ActiveView)
            throw new InvalidOperationException("Expected a manual tab before handoff.");
        ask.PerformClick();
    }

    Map State()
    {
        return new Map {
            {"open", Primary != null}, {"origin", origin}, {"paused", Primary != null && paused},
            {"visible", Visible && tabs.SelectedIndex == 0}, {"granted", !paused && origin != "" && GuestOrigin() == origin}
        };
    }

    // Only evaluate the bundled, fixed observation function. The tool receives
    // JSON values and references from the preceding snapshot, never source.
    async Task<Map> Observe(string action, Map command)
    {
        if (paused || origin == "" || origin != GuestOrigin()) throw new InvalidOperationException("Control paused. Review this site first.");
        if (action != "snapshot" && action != "click" && action != "type" && action != "scroll")
            throw new InvalidOperationException("Unsupported browser action.");
        if (action == "click" || action == "type") {
            string target = command["target"] as string;
            if (token == "" || target == null || !target.StartsWith(token + "-", StringComparison.Ordinal))
                throw new InvalidOperationException("Observe the page again.");
            if (action == "type" && (!(command["text"] is string) || ((string)command["text"]).Length > 2000))
                throw new InvalidOperationException("Invalid field value.");
        }
        if (action == "scroll" && (string)command["direction"] != "up" && (string)command["direction"] != "down")
            throw new InvalidOperationException("Invalid direction.");
        token = action == "snapshot" ? Guid.NewGuid().ToString("N") : "";
        int start = revision;
        var web = Primary.CoreWebView2;
        var frame = json.Deserialize<Map>(await web.CallDevToolsProtocolMethodAsync("Page.getFrameTree","{}"));
        var frameId = ((Map)((Map)frame["frameTree"])["frame"])["id"];
        var world = json.Deserialize<Map>(await web.CallDevToolsProtocolMethodAsync("Page.createIsolatedWorld",
            json.Serialize(new {frameId, worldName = "MygentGuest"})));
        var expression = "(function(){\n" + script + "\nreturn mygentPage(" +
            json.Serialize(origin) + "," + json.Serialize(token) + "," + json.Serialize(command) + ");})()";
        if (start != revision) throw new InvalidOperationException("Page changed.");
        var response = json.Deserialize<Map>(await web.CallDevToolsProtocolMethodAsync("Runtime.evaluate",
            json.Serialize(new {expression, contextId = world["executionContextId"], returnByValue = true})));
        if (start != revision && action == "snapshot") throw new InvalidOperationException("Page changed.");
        if (response.ContainsKey("exceptionDetails")) throw new InvalidOperationException("Could not observe the page.");
        var value = (Map)((Map)response["result"])["value"];
        if (value.ContainsKey("error")) throw new InvalidOperationException((string)value["error"]);
        var state = State();
        if (action == "snapshot") foreach (string key in new []{"controls","text","title"}) state[key] = value[key];
        return state;
    }
    public async Task<object> Run(Map command)
    {
        string action = command["action"] as string;
        if(action=="refreshLibrary"){await Library(false,engine,bar,links);return true;}
        if (action == "ping") return new {version = 1};
        if (action == "status") return State();
        if (busy) throw new InvalidOperationException("Browser is busy.");
        busy = true;
        try {
            if (action == "launch" || action == "open" || action == "navigate") {
                if (action != "launch" && !Allowed(command["url"] as string)) throw new InvalidOperationException("Invalid URL.");
                if (action == "open" && Primary != null) throw new InvalidOperationException("Already open.");
                if (action == "navigate" && (Primary == null || paused)) throw new InvalidOperationException("Control paused.");
                if (!Visible) Show();
                if (Primary == null) await AddTab();
                if (action == "launch") { Activate(); return State(); }
                var web = Primary.CoreWebView2;
                string dest = (string)command["url"];
                SetMode(false);
                origin = new Uri(dest).GetLeftPart(UriPartial.Authority);
                var done = new TaskCompletionSource<bool>();
                EventHandler<CoreWebView2NavigationCompletedEventArgs> finish = (s,e) => done.TrySetResult(e.IsSuccess);
                web.NavigationCompleted += finish;
                try {
                    web.Navigate(dest);
                    if (await Task.WhenAny(done.Task, Task.Delay(22000)) != done.Task || !await done.Task)
                        throw new InvalidOperationException("Navigation failed.");
                } finally { web.NavigationCompleted -= finish; }
                Hide();
            } else if (Primary == null) throw new InvalidOperationException("Open a website first.");
            else if (action == "stop") {
                if (tabs.TabCount > 1) throw new InvalidOperationException("Close personal tabs first.");
                Hide();
                SetMode(true);
                var primary = tabs.TabPages[0];
                tabs.TabPages.Clear();
                primary.Dispose();
            } else if (action == "show" || action == "pause") {
                tabs.SelectedIndex = 0;
                if (action == "pause") SetMode(true);
                Show();
                Activate();
            } else if (action == "hide" || action == "resume") {
                if (action == "resume") SetMode(false);
                Hide();
            } else return await Observe(action,command);
            return State();
        } finally { busy = false; }
    }
}
