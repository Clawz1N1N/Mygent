# Mygent Browser for Chromium

Mygent uses your existing Chromium browser and one dedicated tab. The extension runs a small Manifest V3 service worker on demand. It has no browser engine, extra daemon, telemetry, debugger access or screenshot stream.

## Install

1. Download the [Mygent source tree](https://github.com/Clawz1N1N/Mygent) for your version and extract it. Keep the extracted folder on your computer.
2. In Chrome open `chrome://extensions`. In Edge open `edge://extensions`. Enable **Developer mode**, choose **Load unpacked** and select `tools/browser-extension`, the directory containing `manifest.json`. Pin **Mygent Browser** in the toolbar.
3. Open [Mygent](https://clawz1n1n.github.io/Mygent/) or the desktop host in that browser. Reload any Mygent tab that was already open. The extension accepts the official Pages URL and the local Mygent host on `127.0.0.1` ports 17347 and 17349. Only use these ports for trusted Mygent processes.

## Work in a tab

1. Choose **Browser** in Mygent and open an HTTPS destination or an HTTP loopback test page. The new tab starts in the background and uses your ordinary browser profile. Consider a separate browser profile for tasks involving sensitive sites.
2. Show the dedicated tab. Verify its address and click the **Mygent Browser** toolbar icon in that tab. The **ON** badge grants access to that site in this tab. Return to Mygent. Normal website actions can run while the dedicated tab is inactive. Showing it lets you watch changes or take over. Browsers can suspend inactive tabs.
3. Pause before entering an account name, password, payment details or verification code. Finish sign-in yourself. Return to Mygent and resume only after leaving private screens. Grant the new destination if you changed sites.
4. After granting access, return to Mygent and press **Refresh**. Enter a goal and select **Run task**. The selected model can receive up to eight observations. **Always ask** reviews every step. **Ask for risky actions** allows scrolling. **Full access** also allows ordinary same-site links. Typing and other clicks require approval. Use the down arrow to minimize a running task. The dialog returns for review. Inspect the proposed action and any text you plan to share with the selected model. Ordinary links can trigger site scripts. Website text can contain private or misleading information. Keep sensitive pages out of model context.
5. Click the toolbar icon again on the same site to revoke access. **Stop** cancels the current task. **Close tab** closes the dedicated tab. Stopping or pausing cannot undo a completed click or sign you out of the site.

## Scope and limits

- Access uses Chrome’s temporary `activeTab` permission. Each new site needs a toolbar gesture. The extension cannot attach to an existing personal tab. Reloading Mygent ends its control session. A previously opened website can stay open as an ordinary tab.
- A snapshot includes the main document title, up to 5,000 characters of displayed text and 60 labeled controls. It excludes form values, hidden elements, embedded frames and editable regions. The extension checks the last observed control and its current label, link and position before acting. It rejects stale controls and pages with recognized sign-in or payment fields. Site-specific widgets can evade these checks. Use manual mode for sensitive interactions.
- The agent can click a supported button or link, replace ordinary text in a labeled text field, and scroll. Use the address field for manual navigation. Upload dialogs, CAPTCHAs, pop-ups, embedded frames, privileged browser pages and interactions that require a trusted hardware gesture may require manual input.
- Chrome 116 or newer with extension support is required. Android WebView, iOS WebKit and browsers without compatible extensions cannot grant this access.

## Integration check

Run `node node_modules/playwright-core/cli.js install chromium` and `node tools/browser-extension-test.mjs`. The test uses a disposable Chromium profile and a local fixture. The temporary extension copy substitutes a test-only loopback permission for the physical toolbar gesture. Verify the gesture separately in a regular browser.
