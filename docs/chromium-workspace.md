# Mygent Browser

These controls run in the standalone Chromium desktop application. The website uses the browser extension. The Windows WebView2 fallback shares the bookmark library, engine and bar preferences. Its **Tools** menu provides page search, source export, DevTools, domain blocking and optional WebView2 password saving and autofill for personal tabs. Personal tabs use a separate browser environment. Autofill is disabled in the agent profile. Media selection and host-list import currently require Electron.

## Open a site

Choose **Browser** in the sidebar. The first tab starts in manual mode. Use the home page or address bar to search with DuckDuckGo, Google, Bing, Brave or Ecosia. Changing the provider on the home page also changes address-bar search.

Use the star or Ctrl/Cmd+D to save a page. The same action removes the bookmark. The home page lists all bookmarks and has individual removal buttons. In **Browser tools** choose whether to display the bookmarks bar on the home page, everywhere or nowhere. Mygent stores up to 300 bookmarks in the application's local profile. URL fragments are discarded and common sign-in callbacks are rejected. Avoid bookmarking sensitive links.

Select **Ask Mygent** on the first tab for approved assistance on the current origin. Open personal tabs with **+**. The agent cannot automate those tabs. Take control before entering credentials, using developer tools, or managing downloads. The toolbar supports Ctrl/Cmd+L for the address, Ctrl/Cmd+T for a personal tab and Ctrl/Cmd+W to close a personal tab.

## Test with different accounts

In the Electron browser, choose **Take control** and **Home** in the agent tab. Create a named test profile or select an existing one. Up to eight named profiles and one default agent profile have independent, persistent site storage. Personal tabs keep the original personal partition. To switch accounts return to the manual agent home page first.

Sign in directly to the site, finish any verification, then choose **Ask Mygent**. In named profiles this grants only the current origin. Changing origins requires manual review. The model can interact with the signed-in page and may see its rendered content. It has no profile selection, saved-password or cookie API. Keep unrelated accounts in personal tabs.

Switching profiles discards prior grants and observation targets. **Remove** clears site data for that test profile after confirmation. Bookmarks and search preferences are shared. The profile list and sign-in state stay on this computer and are excluded from bookmark sync.

## Browser tools

- **Find** or Ctrl/Cmd+F searches the page using Chromium's find engine.
- **Save code** or Ctrl/Cmd+S saves the rendered HTML as source text, limited to ten million characters. Review the page first. The source may include private data. Choose a new file ending in .txt.
- **Media** lists up to 250 image, video and audio sources in the main document. An agent can request the picker. The user approves the request, which pauses the agent. Choose a file manually. Downloads support direct HTTPS media on public IPv4 addresses up to 100 MiB. The downloader omits cookies and refuses redirects, query strings, blob streams, credentials and unsupported types.
- **DevTools** opens the inspector for the selected manual tab. The agent receives no inspector API.
- **Ads** toggles a small built-in domain blocklist. **Import rules** accepts plain EasyList or uBlock host anchors, domain exceptions, hosts-file entries and simple static Chromium network rules in JSON for this session. Rules with resource-type conditions, scripts, redirects and cosmetic selectors are ignored. The loader uses a host index and supports a subset of uBlock syntax.
- **Site data** lets you clear a site's cookies after confirmation. This can sign out other tabs on that site. The model receives no cookie or password values.

The main assistant application and the site browser use separate Chromium storage partitions. Browser preference synchronization is limited to approved bookmarks, the selected search engine and bar layout. Browsing sessions remain local.
