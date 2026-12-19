// Guest windows have their own WebView2 environment. Only the main tab
// accepts site operations and only for the origin the user handed over.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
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
    readonly ToolStripButton back, next, reload, ask, close;
    readonly ToolStripStatusLabel note = new ToolStripStatusLabel();
    readonly Func<Task> assist;
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly string script = File.ReadAllText("tools/browser-extension/page.js");
    CoreWebView2Environment environment;
    bool busy, paused = true;
    int revision;
    string origin = "", token = "";
    const string Manual = "Manual control. Sign in privately, then choose Ask Mygent.";
    const string Agent = "Agent tab · View only. Take control to interact, or open a personal tab.";

    public SiteWindow(bool test, Icon icon, Func<Task> callback)
    {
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
        Controls.Add(strip);
        Controls.Add(status);
        strip.Font = Font;
        back = Button("←", "Back", delegate { ActiveView.GoBack(); });
        next = Button("→", "Forward", delegate { ActiveView.GoForward(); });
        reload = Button("↻", "Reload", delegate { ActiveView.Reload(); });
        strip.Items.Add(address);
        address.AccessibleName = "Website address";
        address.KeyDown += (s,e) => {
            if (e.KeyCode == Keys.Enter) { e.SuppressKeyPress = true; Visit(); }
        };
        Button("Go", "Open address", delegate { Visit(); });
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
        strip.Resize += delegate { address.Width = Math.Max(100, strip.Width - 450); };
        tabs.SelectedIndexChanged += delegate { UpdateBar(); };
        FormClosing += (s,e) => {
            if (e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); }
        };
        UpdateBar();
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
        if (!value.Contains("://")) value = "https://" + value;
        if (!Allowed(value)) { note.Text = "Use HTTPS or a loopback HTTP test site."; return; }
        ActiveView.CoreWebView2.Navigate(new Uri(value).AbsoluteUri);
    }
    async Task AddTab()
    {
        if (tabs.TabCount >= 12) throw new InvalidOperationException("Close a personal tab first.");
        if (environment == null) environment = await CoreWebView2Environment.CreateAsync(null,
            Path.Combine(Environment.GetEnvironmentVariable("MYGENT_DATA"), "webview2-sites"), null);
        bool primary = tabs.TabCount == 0;
        var view = new WebView2 { Dock = DockStyle.Fill, AllowExternalDrop = false };
        var tab = new TabPage(primary ? "Mygent" : "New tab") { Tag = view };
        tab.Controls.Add(view);
        tabs.TabPages.Add(tab);
        tabs.SelectedTab = tab;
        try {
            await view.EnsureCoreWebView2Async(environment);
            var web = view.CoreWebView2;
            web.Settings.IsWebMessageEnabled = false;
            web.Settings.AreHostObjectsAllowed = false;
            web.Settings.AreDevToolsEnabled = false;
            web.Settings.IsPasswordAutosaveEnabled = false;
            web.Settings.IsGeneralAutofillEnabled = false;
            web.Settings.AreDefaultContextMenusEnabled = false;
            web.Settings.AreDefaultScriptDialogsEnabled = false;
            web.Settings.AreBrowserAcceleratorKeysEnabled = false;
            web.NewWindowRequested += (s,e) => e.Handled = true;
            web.PermissionRequested += (s,e) => e.State = CoreWebView2PermissionState.Deny;
            web.DownloadStarting += (s,e) => e.Cancel = true;
            web.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
            web.WebResourceRequested += (s,e) => {
                Uri uri;
                if (Uri.TryCreate(e.Request.Uri,UriKind.Absolute,out uri) && (uri.Port == 17347 || uri.Port == 17349))
                    e.Response = environment.CreateWebResourceResponse(null,403,"Forbidden","");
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
