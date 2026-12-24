//! Rune owns navigation and tab state. Native views are allocated only on first use.
#[cfg(any(
    target_os = "windows",
    target_os = "macos",
    target_os = "ios",
    target_os = "linux"
))]
#[path = "site_agent.rs"]
mod guide;
#[cfg(not(target_os = "android"))]
mod observation {
    use serde::Deserialize;
    use serde_json::{Value, json};
    include!("site_observation.rs");
}
#[cfg(target_arch = "wasm32")]
#[path = "web_tab.rs"]
mod extension;
use super::*;
use rune::native_view::NativeView;
use url::Url;

pub(crate) const ENGINES: [(&str, &str); 3] = [
    ("DuckDuckGo", "https://duckduckgo.com/"),
    ("Google", "https://www.google.com/search"),
    ("Bing", "https://www.bing.com/search"),
];
#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Preferences {
    pub(crate) bookmarks: Vec<String>,
    pub(crate) engine: usize,
    pub(crate) always: bool,
}
#[derive(Default)]
pub struct Browser {
    #[cfg(target_arch = "wasm32")]
    extension: extension::Panel,
    pub open: bool,
    pub prefs: Preferences,
    address: TextEdit,
    choosing: bool,
    bar_start: usize,
    bookmark_query: TextEdit,
    removed: Option<(usize, String)>,
    tabs: Vec<Tab>,
    #[cfg(target_os = "linux")]
    pump: Option<std::sync::mpsc::Sender<()>>,

    active: usize,
    next: u64,
    status: String,
}
struct Tab {
    id: u64,
    url: String,
    #[cfg(any(
        target_os = "windows",
        target_os = "macos",
        target_os = "ios",
        target_os = "linux"
    ))]
    web: Option<wry::WebView>,
    #[cfg(any(
        target_os = "windows",
        target_os = "macos",
        target_os = "ios",
        target_os = "linux"
    ))]
    profile: Option<wry::WebContext>,
    #[cfg(any(
        target_os = "windows",
        target_os = "macos",
        target_os = "ios",
        target_os = "linux"
    ))]
    guide: guide::Guide,
    #[cfg(any(
        target_os = "windows",
        target_os = "macos",
        target_os = "ios",
        target_os = "linux"
    ))]
    loaded: bool,
    slot: NativeView,
}
pub(crate) fn checked(raw: &str) -> Option<Url> {
    if raw.len() > 4096 || raw.chars().any(|c| c.is_control() || c == '\\') {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    if url.as_str().len() > 4096
        || !url.username().is_empty()
        || url.password().is_some()
        || url.scheme() != "https"
        || url.host_str().is_none()
    {
        return None;
    }
    Some(url)
}
fn destination(text: &str, engine: usize) -> Option<String> {
    let raw = text.trim();
    if raw.is_empty() || raw.len() > 4096 {
        return None;
    }
    let url = if raw.contains("://") || raw.contains(':') && !raw.contains(' ') {
        checked(raw)?
    } else if raw.contains('.') && !raw.contains(char::is_whitespace) {
        checked(&format!("https://{raw}"))?
    } else {
        let mut url = Url::parse(ENGINES.get(engine)?.1).ok()?;
        url.query_pairs_mut().append_pair("q", raw);
        url
    };
    (url.as_str().len() <= 4096).then(|| url.into())
}
fn short(raw: &str) -> String {
    checked(raw)
        .and_then(|v| v.host_str().map(|s| s.chars().take(26).collect()))
        .unwrap_or_else(|| "Home".to_owned())
}
impl Browser {
    pub fn new(mut prefs: Preferences) -> Self {
        prefs.bookmarks.retain(|url| checked(url).is_some());
        prefs.bookmarks.truncate(128);
        prefs.engine %= ENGINES.len();
        Self {
            prefs,
            ..Self::default()
        }
    }
    fn open_saved(&mut self, url: &str, new_tab: bool) {
        if !self.prefs.bookmarks.iter().any(|v| v == url) || checked(url).is_none() {
            self.status = "This bookmark is no longer available.".into();
            return;
        }
        if new_tab {
            self.add()
        }
        self.navigate(url)
    }
    fn tab(&self) -> Option<&Tab> {
        self.tabs.get(self.active)
    }
    fn add(&mut self) {
        self.next += 1;
        self.tabs.push(Tab {
            id: self.next,
            url: String::new(),
            slot: NativeView::new(),
            #[cfg(any(
                target_os = "windows",
                target_os = "macos",
                target_os = "ios",
                target_os = "linux"
            ))]
            web: None,
            #[cfg(any(
                target_os = "windows",
                target_os = "macos",
                target_os = "ios",
                target_os = "linux"
            ))]
            profile: None,
            #[cfg(any(
                target_os = "windows",
                target_os = "macos",
                target_os = "ios",
                target_os = "linux"
            ))]
            guide: Default::default(),
            #[cfg(any(
                target_os = "windows",
                target_os = "macos",
                target_os = "ios",
                target_os = "linux"
            ))]
            loaded: false,
        });
        self.select(self.tabs.len() - 1)
    }
    fn select(&mut self, index: usize) {
        let Some(tab) = self.tabs.get(index) else {
            return;
        };
        self.choosing = false;
        self.active = index;
        self.address = TextEdit::new(tab.url.clone());
        self.status.clear()
    }
    fn remove(&mut self) {
        if self.active < self.tabs.len() {
            self.tabs.remove(self.active);
        }
        #[cfg(target_os = "linux")]
        self.stop_idle_pump();
        if self.tabs.is_empty() {
            self.add()
        } else {
            self.select(self.active.min(self.tabs.len() - 1))
        }
    }
    fn navigate(&mut self, raw: &str) {
        let Some(url) = destination(raw, self.prefs.engine) else {
            self.status = "Enter an HTTPS address without credentials or a search query.".into();
            return;
        };
        if self.tabs.is_empty() {
            self.add()
        }
        self.status.clear();
        self.address = TextEdit::new(url.clone());
        self.next += 1;
        let tab = &mut self.tabs[self.active];
        #[cfg(any(
            target_os = "windows",
            target_os = "macos",
            target_os = "ios",
            target_os = "linux"
        ))]
        {
            tab.guide.clear_find();
            tab.guide.cancel();
            if checked(&tab.url).map(|u| u.origin()) != checked(&url).map(|u| u.origin()) {
                tab.guide.goal = Default::default()
            }
        }
        #[cfg(any(
            target_os = "windows",
            target_os = "macos",
            target_os = "ios",
            target_os = "linux"
        ))]
        if let Some(web) = &tab.web {
            tab.loaded = false;
            if web.load_url(&url).is_err() {
                self.status = "Navigation failed.".into();
                return;
            }
        } else {
            tab.id = self.next
        }
        #[cfg(target_arch = "wasm32")]
        {
            tab.id = self.next;
        }
        tab.url = url;
    }
    #[cfg(target_os = "linux")]
    fn stop_idle_pump(&mut self) {
        if self.tabs.iter().all(|t| t.web.is_none()) {
            self.pump = None
        }
    }
    fn home(&mut self) {
        let i = self.active;
        if let Some(tab) = self.tabs.get_mut(i) {
            #[cfg(any(
                target_os = "windows",
                target_os = "macos",
                target_os = "ios",
                target_os = "linux"
            ))]
            {
                tab.web = None;
                tab.loaded = false;
                tab.profile = None;
                tab.guide = Default::default();
            }
            tab.slot = NativeView::new();
            tab.url.clear();
        }
        #[cfg(target_os = "linux")]
        self.stop_idle_pump();
        self.address = TextEdit::default();
        self.status.clear()
    }
}
impl State {
    // Never carry an approved action or a pending observation into another chat.
    pub(super) fn reset_automation(&mut self) {
        #[cfg(target_arch = "wasm32")]
        {
            self.voice.cancel();
            self.browser.extension.reset();
        }
        #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
        if self.control.open {
            self.control.close();
        }
        #[cfg(any(
            target_os = "windows",
            target_os = "macos",
            target_os = "linux",
            target_os = "ios"
        ))]
        for t in &mut self.browser.tabs {
            t.guide.reset();
        }
    }
    pub fn open_browser(&mut self) {
        self.history = false;
        self.browser.open = true;
        if self.browser.tabs.is_empty() {
            self.browser.add()
        }
    }
    fn browse(&mut self) {
        let raw = self.browser.address.text.clone();
        self.browser.navigate(&raw)
    }
    fn remove_bookmark(&mut self, url: &str) {
        let b = &mut self.browser;
        if let Some(i) = b.prefs.bookmarks.iter().position(|v| v == url) {
            b.removed = Some((i, b.prefs.bookmarks.remove(i)));
            b.bar_start = 0;
            self.save();
        }
    }
    fn undo_bookmark(&mut self) {
        let b = &mut self.browser;
        if let Some((i, url)) = b.removed.take() {
            let list = &mut b.prefs.bookmarks;
            if list.contains(&url) {
                return;
            }
            if list.len() >= 128 {
                b.removed = Some((i, url));
                b.status = "Bookmark limit reached.".into();
                return;
            }
            list.insert(i.min(list.len()), url);
            b.bar_start = 0;
            self.save();
        }
    }
    fn bookmark(&mut self) {
        let b = &mut self.browser;
        let Some(url) = b
            .tab()
            .map(|t| t.url.clone())
            .filter(|u| checked(u).is_some())
        else {
            return;
        };
        let list = &mut b.prefs.bookmarks;
        if list.contains(&url) {
            return self.remove_bookmark(&url);
        } else if list.len() < 128 {
            b.bar_start = 0;
            list.insert(0, url)
        } else {
            b.status = "Bookmark limit reached.".into()
        }
        self.save()
    }
}

#[cfg(any(
    target_os = "windows",
    target_os = "macos",
    target_os = "ios",
    target_os = "linux"
))]
mod desktop {
    use super::*;
    use wry::{
        NewWindowResponse, PageLoadEvent, Rect, WebContext, WebViewBuilder,
        dpi::{LogicalPosition, LogicalSize},
    };
    impl State {
        pub(super) fn mount_site(&mut self, id: u64, size: [f32; 4]) -> Result<(), String> {
            let tab = self
                .browser
                .tabs
                .iter_mut()
                .find(|t| t.id == id)
                .ok_or("Closed tab.")?;
            let bounds = Rect {
                position: LogicalPosition::new(0., 0.).into(),
                size: LogicalSize::new(size[2].max(1.), size[3].max(1.)).into(),
            };
            if let Some(w) = &tab.web {
                return w
                    .set_bounds(bounds)
                    .map_err(|_| "Could not resize the browser.".into());
            }
            if !tab.slot.is_backed() {
                return Err("No embedded view available. Use Open externally.".into());
            }
            #[cfg(target_os = "linux")]
            {
                if std::env::var("XDG_SESSION_TYPE").as_deref() == Ok("wayland")
                    || std::env::var_os("WAYLAND_DISPLAY").is_some()
                {
                    return Err("Use Open externally on Wayland.".into());
                }
                gtk::init().map_err(|_| "WebKitGTK unavailable.")?;
            }
            let handle = self.handle.clone();
            #[cfg(target_os = "ios")]
            let mut profile = WebContext::new(None);
            #[cfg(not(target_os = "ios"))]
            let mut profile = {
                let base = std::env::var_os(if cfg!(windows) {
                    "LOCALAPPDATA"
                } else {
                    "HOME"
                })
                .ok_or("Missing local data directory.")?;
                let path = std::path::PathBuf::from(base)
                    .join("Mygent")
                    .join("Browser");
                if !path.is_absolute() {
                    return Err("Invalid local browser directory.".into());
                }
                std::fs::create_dir_all(&path).map_err(|_| "Browser profile unavailable.")?;
                WebContext::new(Some(path))
            };
            let web = WebViewBuilder::new_with_web_context(&mut profile)
                .with_url(tab.url.clone())
                .with_bounds(bounds)
                .with_navigation_handler(|u| checked(&u).is_some())
                .with_download_started_handler(|_, _| false)
                .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
                .with_on_page_load_handler(move |event, url| {
                    if checked(&url).is_none() {
                        return;
                    }
                    handle.update(move |s, _| {
                        if let Some((i, tab)) = s
                            .browser
                            .tabs
                            .iter_mut()
                            .enumerate()
                            .find(|(_, t)| t.id == id && !t.url.is_empty())
                        {
                            if matches!(event, PageLoadEvent::Finished) {
                                if tab.url == url {
                                    tab.loaded = true
                                }
                                return;
                            }
                            tab.loaded = false;
                            tab.guide.clear_find();
                            tab.guide.cancel();
                            if checked(&tab.url).map(|u| u.origin())
                                != checked(&url).map(|u| u.origin())
                            {
                                tab.guide.goal = Default::default()
                            }
                            tab.url = url.clone();
                            if i == s.browser.active {
                                s.browser.address = TextEdit::new(url)
                            }
                        }
                    });
                })
                .build_as_child(&tab.slot)
                .map_err(|_| "Could not start the system webview. Use Open externally.")?;
            tab.web = Some(web);
            tab.profile = Some(profile);
            tab.slot.set_occupied(true);
            #[cfg(target_os = "linux")]
            {
                if self.browser.pump.is_some() {
                    return Ok(());
                }
                let sender = self.handle.clone();
                let (tx, rx) = std::sync::mpsc::channel::<()>();
                self.browser.pump = Some(tx);
                std::thread::spawn(move || {
                    while let Err(std::sync::mpsc::RecvTimeoutError::Timeout) =
                        rx.recv_timeout(std::time::Duration::from_millis(32))
                    {
                        sender.update(move |_, tx| {
                            tx.live_only();
                            for _ in 0..8 {
                                if !gtk::events_pending() {
                                    break;
                                }
                                gtk::main_iteration_do(false);
                            }
                        });
                    }
                });
            }
            Ok(())
        }
        fn find_page(&mut self, back: bool) {
            let b = &mut self.browser;
            let Some(tab) = b.tabs.get_mut(b.active) else {
                return;
            };
            let Some(web) = tab.web.as_ref() else { return };
            let Some(js) = tab.guide.find_script(&tab.url, back) else {
                return;
            };
            let id = tab.id;
            let generation = tab.guide.find_generation;
            let handle = self.handle.clone();
            if web
                .evaluate_script_with_callback(&js, move |raw| {
                    handle.update(move |s, _| {
                        if let Some(t) = s
                            .browser
                            .tabs
                            .iter_mut()
                            .find(|t| t.id == id && t.guide.find_generation == generation)
                        {
                            t.guide.find_status = match raw.trim() {
                                "true" => "Match selected",
                                "false" => "No match",
                                _ => "Find unavailable on this page",
                            };
                        }
                    });
                })
                .is_err()
            {
                tab.guide.find_status = "Cannot search this page";
            }
        }
        fn page_action(&mut self, action: &str) {
            let Some(web) = self.browser.tab().and_then(|t| t.web.as_ref()) else {
                return;
            };
            let r = match action {
                "back" => web.evaluate_script("history.back()"),
                "forward" => web.evaluate_script("history.forward()"),
                _ => web.reload(),
            };
            if r.is_err() {
                self.browser.status = "Page action failed.".into()
            }
        }
    }
    pub(super) fn nav(s: &State) -> El {
        let mut nav = row()
            .gap(4.)
            .child(button("site-back", "Back", false, s.dark, |s| {
                s.page_action("back")
            }))
            .child(button("site-forward", "Next", false, s.dark, |s| {
                s.page_action("forward")
            }))
            .child(button("site-reload", "Reload", false, s.dark, |s| {
                s.page_action("reload")
            }));
        let Some(t) = s.browser.tab().filter(|t| t.loaded) else {
            return nav;
        };
        nav = nav.child(button(
            "site-find",
            "Find",
            t.guide.find_open,
            s.dark,
            |s| {
                let b = &mut s.browser;
                let g = &mut b.tabs[b.active].guide;
                if g.find_open {
                    g.clear_find()
                } else {
                    g.find_open = true
                }
            },
        ));
        if !t.guide.find_open {
            return nav;
        }
        let theme = tok::theme(s.dark);
        col()
            .gap(4.)
            .child(nav)
            .child(
                row()
                    .w_full()
                    .gap(4.)
                    .child(
                        text_input(&t.guide.query, type_::BODY)
                            .key("page-query")
                            .grow(1.)
                            .min_w(0.)
                            .h(36.)
                            .color(theme.text)
                            .placeholder("Find on page", theme.text_secondary)
                            .on_edit(|s: &mut State| {
                                let b = &mut s.browser;
                                let g = &mut b.tabs[b.active].guide;
                                g.find_generation += 1;
                                g.find_status = "";
                                &mut g.query
                            })
                            .on_submit(|s: &mut State, _| s.find_page(false)),
                    )
                    .child(button("match-prev", "Prev", false, s.dark, |s| {
                        s.find_page(true)
                    }))
                    .child(button("match-next", "Next", false, s.dark, |s| {
                        s.find_page(false)
                    })),
            )
            .child(
                text(t.guide.find_status)
                    .color(theme.text_secondary)
                    .font(type_::LABEL),
            )
    }
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen(inline_js = r#"
export function showSite(host,url){
  const frame=document.createElement("iframe")
  frame.sandbox="allow-forms allow-scripts"
  frame.referrerPolicy="no-referrer"
  frame.style.cssText="width:100%;height:100%;border:0;display:block"
  frame.title="Site preview"
  frame.src=url
  host.replaceChildren(frame)
}"#)]
extern "C" {
    #[wasm_bindgen(js_name=showSite)]
    fn show_site(host: &JsValue, url: &str);
}

fn site(tab: &Tab) -> El {
    let id = tab.id;
    let surface = el()
        .key(format!("site-{id}"))
        .w_full()
        .grow(1.)
        .min_h(0.)
        .native_view(&tab.slot);
    #[cfg(any(
        target_os = "windows",
        target_os = "linux",
        target_os = "macos",
        target_os = "ios"
    ))]
    let surface = surface.on_layout_tx(move |_: &mut State, size, tx| {
        // Rune attaches native slots during presentation, after layout.
        tx.after_presented(move |s: &mut State, _, _| {
            if s.browser.open
                && s.browser
                    .tab()
                    .is_some_and(|t| t.id == id && !t.url.is_empty())
                && let Err(e) = s.mount_site(id, size)
            {
                s.browser.status = e
            }
        });
    });
    #[cfg(target_arch = "wasm32")]
    let surface = surface.on_mount(move |_: &mut State, tx| {
        tx.after_presented(move |s: &mut State, _, _| {
            if let Some(t) = s.browser.tab().filter(|t| t.id == id)
                && let Some(host) = t.slot.html_element()
            {
                show_site(host.as_ref(), &t.url)
            }
        });
    });
    surface
}
pub fn view(s: &State, small: bool) -> El {
    let b = &s.browser;
    let t = tok::theme(s.dark);
    #[cfg(target_arch = "wasm32")]
    if b.extension.active {
        return extension::panel(s);
    }
    let Some(tab) = b.tab() else { return el() };
    let label = |v: &str| text(v.to_owned()).wrap().color(t.text);
    let count = b.tabs.len();
    let mut tabs = row().w_full().gap(5.).items_center();
    if count > 1 {
        tabs = tabs
            .child(button("site-prev-tab", "‹", false, s.dark, |s| {
                let b = &mut s.browser;
                b.select(if b.active == 0 {
                    b.tabs.len() - 1
                } else {
                    b.active - 1
                })
            }))
            .child(button("site-next-tab", "›", false, s.dark, |s| {
                let b = &mut s.browser;
                b.select((b.active + 1) % b.tabs.len())
            }));
    }
    let title = short(&tab.url);
    tabs = tabs.child(button(
        "site-tabs",
        &format!(
            "{}/{} · {}",
            b.active + 1,
            count,
            title
                .chars()
                .take(if small { 14 } else { 48 })
                .collect::<String>()
        ),
        b.choosing,
        s.dark,
        |s| s.browser.choosing ^= true,
    ));
    let mut body = col()
        .h_full()
        .grow(1.)
        .min_w(0.)
        .padding(12.)
        .gap(9.)
        .child(
            row()
                .w_full()
                .items_center()
                .gap(6.)
                .child(button("browser-close", "Chat", false, s.dark, |s| {
                    s.browser.open = false
                }))
                .child(text("Browser").grow(1.).color(t.text))
                .child(button("site-new", "+ Tab", false, s.dark, |s| {
                    s.browser.add()
                }))
                .child(button("site-remove", "Close tab", false, s.dark, |s| {
                    s.browser.remove()
                })),
        )
        .child(tabs);
    #[cfg(target_arch = "wasm32")]
    {
        body = body.child(button(
            "agent-tab",
            "Agent tab · browser extension",
            false,
            s.dark,
            extension::open,
        ));
    }
    if b.choosing {
        let mut pages = col().w_full().gap(5.);
        for (i, page) in b.tabs.iter().enumerate() {
            let id = page.id;
            let title = if page.url.is_empty() {
                "New tab"
            } else {
                page.url.as_str()
            };
            pages = pages.child(button(
                &format!("site-tab-{id}"),
                &format!(
                    "{} · {}",
                    i + 1,
                    title
                        .chars()
                        .take(if small { 28 } else { 80 })
                        .collect::<String>()
                ),
                i == b.active,
                s.dark,
                move |s| {
                    if let Some(idx) = s.browser.tabs.iter().position(|t| t.id == id) {
                        s.browser.select(idx)
                    }
                },
            ));
        }
        return body.child(
            col()
                .grow(1.)
                .min_h(0.)
                .scroll(ScrollSpec::default())
                .child(pages),
        );
    }
    body = body.child(
        row()
            .w_full()
            .gap(6.)
            .items_center()
            .child(button("site-home", "Home", false, s.dark, |s| {
                s.browser.home()
            }))
            .child(
                text_input(&b.address, type_::BODY)
                    .key("site-url")
                    .label("Address or search")
                    .placeholder("Search or HTTPS address", t.text_secondary)
                    .grow(1.)
                    .min_w(0.)
                    .h(40.)
                    .color(t.text)
                    .on_edit(|s: &mut State| &mut s.browser.address)
                    .on_submit(|s: &mut State, _| s.browse()),
            )
            .child(button("site-go", "Go", true, s.dark, State::browse)),
    );
    if !b.status.is_empty() {
        body = body.child(label(&b.status))
    }
    if tab.url.is_empty() {
        let mut home = col().gap(10.).w_full().child(
            text("Search engine")
                .font(type_::LABEL)
                .color(t.text_secondary),
        );
        for (i, (name, _)) in ENGINES.iter().enumerate() {
            home = home.child(button(
                &format!("engine{i}"),
                name,
                i == b.prefs.engine,
                s.dark,
                move |s| {
                    s.browser.prefs.engine = i;
                    s.save()
                },
            ))
        }
        home = home
            .child(text("Bookmarks").font(type_::TITLE).color(t.text))
            .child(button(
                "bar",
                "Always show bookmarks",
                b.prefs.always,
                s.dark,
                |s| {
                    s.browser.prefs.always ^= true;
                    s.save()
                },
            ));
        if b.removed.is_some() {
            home = home.child(button(
                "bookmark-undo",
                "Undo local removal",
                false,
                s.dark,
                State::undo_bookmark,
            ));
        }
        if !b.prefs.bookmarks.is_empty() || !b.bookmark_query.text.is_empty() {
            home = home.child(
                text_input(&b.bookmark_query, type_::BODY)
                    .key("bookmark-filter")
                    .label("Filter bookmarks")
                    .placeholder("Filter saved addresses", t.text_secondary)
                    .w_full()
                    .h(38.)
                    .color(t.text)
                    .on_edit(|s: &mut State| &mut s.browser.bookmark_query),
            );
        }
        let query = b.bookmark_query.text.trim().to_lowercase();
        let mut matched = false;
        for (i, url) in b.prefs.bookmarks.iter().enumerate() {
            if !query.is_empty() && !url.to_lowercase().contains(&query) {
                continue;
            }
            matched = true;
            let here = url.clone();
            let new = url.clone();
            let remove = url.clone();
            home = home.child(
                col()
                    .w_full()
                    .gap(4.)
                    .child(text(url.clone()).color(t.text).wrap())
                    .child(
                        row()
                            .gap(5.)
                            .child(button(
                                &format!("bookmark{i}"),
                                "Open",
                                false,
                                s.dark,
                                move |s| s.browser.open_saved(&here, false),
                            ))
                            .child(button(
                                &format!("bookmark-new{i}"),
                                "New tab",
                                false,
                                s.dark,
                                move |s| s.browser.open_saved(&new, true),
                            ))
                            .child(button(
                                &format!("bookmark-remove{i}"),
                                "Remove",
                                false,
                                s.dark,
                                move |s| s.remove_bookmark(&remove),
                            )),
                    ),
            );
        }
        if !matched && !query.is_empty() {
            home = home.child(label("No matching bookmarks."))
        }
        return body.child(
            col()
                .grow(1.)
                .min_h(0.)
                .scroll(ScrollSpec::default())
                .child(home),
        );
    }
    let save = if b.prefs.bookmarks.contains(&tab.url) {
        "Unsave"
    } else {
        "Save"
    };
    body = body.child(
        row()
            .gap(6.)
            .child(button("site-save", save, false, s.dark, State::bookmark))
            .child(
                button(
                    "site-external",
                    if cfg!(target_os = "android") {
                        "View in Mygent"
                    } else {
                        "Open externally"
                    },
                    false,
                    s.dark,
                    |_| {},
                )
                .on_press(|s: &mut State, tx: &mut rune::Tx| {
                    if let Some(tab) = s.browser.tab()
                        && let Some(url) = checked(&tab.url)
                        && {
                            #[cfg(target_os = "android")]
                            let url = format!("https://mygent.invalid/view#{}", url);
                            tx.open_url_redacted(url.as_str()).is_err()
                        }
                    {
                        s.browser.status = "System browser unavailable.".into()
                    }
                }),
            ),
    );
    if b.prefs.always && !b.prefs.bookmarks.is_empty() {
        let size = if small { 1 } else { 3 };
        let total = b.prefs.bookmarks.len();
        let start = b.bar_start.min(total - 1);
        let mut links = row().gap(6.);
        if total > size {
            links = links
                .child(button("bar-prev", "‹", false, s.dark, move |s| {
                    s.browser.bar_start = if start == 0 {
                        (total - 1) / size * size
                    } else {
                        start.saturating_sub(size)
                    }
                }))
                .child(button("bar-next", "›", false, s.dark, move |s| {
                    s.browser.bar_start = if start + size >= total {
                        0
                    } else {
                        start + size
                    }
                }));
        }
        for (i, url) in b.prefs.bookmarks.iter().enumerate().skip(start).take(size) {
            let saved = url.clone();
            links = links.child(button(
                &format!("bar{i}"),
                &short(url).chars().take(12).collect::<String>(),
                false,
                s.dark,
                move |s| s.browser.open_saved(&saved, false),
            ))
        }
        body = body.child(links)
    }
    #[cfg(any(
        target_os = "windows",
        target_os = "macos",
        target_os = "ios",
        target_os = "linux"
    ))]
    {
        body = body.child(desktop::nav(s));
        if tab.web.is_some() && tab.loaded {
            body = body.child(guide::panel(s, tab));
        }
    }
    #[cfg(target_arch = "wasm32")]
    {
        body = body.child(label("Some websites require Open externally."));
    }
    #[cfg(target_os = "android")]
    {
        return body.child(label(
            "View in Mygent opens the Android browser panel. Close it to return to this tab.",
        ));
    }
    #[cfg(not(target_os = "android"))]
    body.child(site(tab))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browser_routes_queries_without_leaking_credentials_or_loading_active_schemes() {
        for raw in [
            "javascript:1",
            "file:///etc/hosts",
            "https://user:pwd@example.test",
            "http://example.test",
            "data:text/html,hello",
            "https://example.test\\evil",
        ] {
            assert!(destination(raw, 0).is_none(), "{raw}");
        }
        assert_eq!(
            destination("example.test", 0).unwrap(),
            "https://example.test/"
        );
        let long = format!("https://example.test/{}", "a".repeat(3000));
        assert_eq!(destination(&long, 0).as_deref(), Some(long.as_str()));
        assert!(destination(&"語".repeat(900), 0).is_none());
        let query = destination("a & b", 1).unwrap();
        assert_eq!(
            checked(&query).unwrap().query_pairs().next().unwrap().1,
            "a & b"
        );
        let mut b = Browser::new(Preferences {
            engine: 20,
            bookmarks: vec!["javascript:1".into(), query.clone()],
            always: true,
        });
        assert_eq!(b.prefs.bookmarks, [query]);
        b.navigate("example.test");
        b.add();
        b.navigate("second.test");
        b.select(0);
        assert_eq!(b.address.text, "https://example.test/");
        b.remove();
        assert_eq!(b.address.text, "https://second.test/");
        b.home();
        assert!(b.tab().unwrap().url.is_empty());
        for _ in 0..10 {
            b.add()
        }
        assert_eq!(b.tabs.len(), 11);
        assert_eq!(b.active, 10);
    }
    #[test]
    fn bookmark_actions_bind_to_address_even_after_sync() {
        let mut rt = app().headless_runtime((390., 840.), rune::Env::default());
        let s = &mut rt.state;
        s.open_browser();
        let url = "https://example.org/book";
        let other = "https://example.org/new";
        s.browser.prefs.bookmarks = vec![other.into(), url.into()];
        s.remove_bookmark(url);
        s.browser.open_saved(url, true);
        assert_eq!(s.browser.tabs.len(), 1);
        assert!(s.browser.tab().unwrap().url.is_empty());
        s.undo_bookmark();
        assert_eq!(s.browser.prefs.bookmarks, [other, url]);
        s.browser.open_saved(url, true);
        assert_eq!(s.browser.tabs.len(), 2);
        assert_eq!(s.browser.tab().unwrap().url, url);
        s.remove_bookmark(other);
        s.browser.prefs.bookmarks.push(other.into());
        s.undo_bookmark();
        assert_eq!(s.browser.prefs.bookmarks, [url, other]);
    }
    #[test]
    fn browser_home_has_navigation_on_phone_and_desktop() {
        for size in [(390., 840.), (1280., 720.)] {
            let mut rt = app().headless_runtime(size, rune::Env::default());
            rt.state.open_browser();
            rt.frame(0.);
            assert!(rt.find("site-go").is_some());
            for _ in 0..21 {
                rt.state.browser.add()
            }
            rt.state.browser.choosing = true;
            rt.invalidate();
            rt.frame(0.1);
            assert!(rt.find("site-tab-22").is_some());
            rt.state.browser.select(0);
            assert!(!rt.state.browser.choosing);
            rt.state.browser.prefs.always = true;
            rt.state.browser.prefs.bookmarks = (0..10)
                .map(|n| format!("https://example.org/{n}"))
                .collect();
            rt.state.browser.bookmark_query = TextEdit::new("ORG/3".to_owned());
            rt.invalidate();
            rt.frame(0.15);
            assert!(rt.find("bookmark-filter").is_some());
            assert!(rt.find("bookmark-new3").is_some());
            assert!(rt.find("bookmark-remove3").is_some());
            assert!(rt.find("bookmark0").is_none());
            rt.state.browser.bar_start = 9;
            rt.state.browser.navigate("https://example.org");
            rt.invalidate();
            rt.frame(0.2);
            assert!(rt.find("bar9").is_some());
        }
    }
}
