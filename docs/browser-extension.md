# Mygent Browser for Chrome and Firefox

Use this extension for the Mygent web app on GitHub Pages. It uses your existing browser and one dedicated tab. The instructions describe this source branch. Check the version of the deployed web app before connecting.

## Using the desktop app?

In [development builds of the dedicated desktop app](desktop-distribution.md), **Browser** opens an integrated window without installing an extension. Open a site, select **Ask Mygent** and enter your goal. Watch the read-only agent tab or open personal tabs with **+**. Select **Take control** before signing in manually. The Windows WebView2 fallback includes its own tabbed window. The Flatpak opens a local web client in the system browser. The extension's shipped permissions cover the hosted site only.

## Install

1. Download the [Mygent source tree](https://github.com/Clawz1N1N/Mygent) for your version and extract it. Keep the extracted folder on your computer.
2. In Chrome open `chrome://extensions`. In Edge open `edge://extensions`. Enable **Developer mode**, choose **Load unpacked** and select `tools/browser-extension`, the directory containing `manifest.json`. Pin **Mygent Browser** in the toolbar.
3. In Firefox 140 or later open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and select the same manifest. The temporary installation lasts until Firefox restarts.
4. Open or reload [Mygent](https://clawz1n1n.github.io/Mygent/). Open the toolbar popup to select the web agent, add a draft, send a message, open Browser or stop a running chat. The shipped manifest only connects to the published web app.

## Work in a tab

1. Choose **Browser** in Mygent and open an HTTPS destination or an HTTP loopback test page. The new tab starts in the background and uses your ordinary browser profile. Consider a separate browser profile for tasks involving sensitive sites.
2. Show the dedicated tab. Verify its address and open **Mygent Browser** in that tab and grant access in its popup. The **ON** badge grants access to that site in this tab. Return to Mygent. Normal website actions can run while the dedicated tab is inactive. Showing it lets you watch changes or take over. Browsers can suspend inactive tabs.
3. Pause before entering an account name, password, payment details or verification code. Finish sign-in yourself. Return to Mygent and resume only after leaving private screens. Grant the new destination if you changed sites.
4. After granting access, return to Mygent and press **Refresh**. Enter a goal and select **Run task**. The selected model can receive up to eight observations. **Always ask** reviews every step. **Ask for risky actions** allows scrolling. **Full access** also allows ordinary same-site links. Typing and other clicks require approval. Use the down arrow to minimize a running task. The dialog returns for review. Inspect the proposed action and any text you plan to share with the selected model. Ordinary links can trigger site scripts. Website text can contain private or misleading information. Keep sensitive pages out of model context.
5. Use the toolbar popup on the same site to revoke access. **Stop** cancels the current task. **Close tab** closes the dedicated tab. Stopping or pausing cannot undo a completed click or sign you out of the site.

## Optional screen controls

Before granting site access, select **Allow screenshots and reviewed screen actions**. If already connected, revoke and grant again. In the web app's screen controls choose **Connect tab**. The extension briefly shows the dedicated tab to take a JPEG, then returns to the controller. Each frame expires after 29 seconds and accepts one reviewed batch with at most eight actions. Use single left clicks on visible controls, click a labeled input before sending text, and scroll only at the end. Check the result before proceeding. A change in the page may stop a batch after some actions have run.

The screen grant lasts at most five minutes. Pause, stop or revoke to end it. A screenshot can include personal information, typed values and embedded frames even when a DOM snapshot excludes them. Keep private pages out of screen mode. Only share the image with a vision model when appropriate.

## Scope and limits

- Access uses Chrome’s temporary `activeTab` permission. Each new site needs a toolbar gesture. The extension cannot attach to an existing personal tab. Reloading Mygent ends its control session. A previously opened website can stay open as an ordinary tab.
- A DOM snapshot includes the main document title, up to 5,000 characters of displayed text and 60 labeled controls. It excludes form values, hidden elements, embedded frames and editable regions. The extension checks the last observed control and its current label, link and position before acting. It rejects stale controls and pages with recognized sign-in or payment fields. Site-specific widgets can evade these checks. Use manual mode for sensitive interactions.
- The agent can click a supported button or link, replace ordinary text in a labeled text field, and scroll. Use the address field for manual navigation. Upload dialogs, CAPTCHAs, pop-ups, embedded frames, privileged browser pages and interactions that require a trusted hardware gesture may require manual input.
- Chrome 121 or newer or Firefox 140 or newer with extension support is required. Android WebView, iOS WebKit and browsers without compatible extensions cannot grant this access.

## Integration check

Run `node node_modules/playwright-core/cli.js install chromium` and `node tools/browser-extension-test.mjs`. The test uses a disposable Chromium profile and a local fixture. Only the temporary test copy uses `<all_urls>` for Chrome’s visible-tab capture API because the automation cannot generate the physical toolbar gesture. The shipped manifest has no host permissions. Verify the gesture separately in a regular browser.
