# Testing

There are four layers. Presubmit runs all of them on every pull request.

| Layer | Command | What it proves |
| --- | --- | --- |
| Unit and contract | `npm test` | Logic in each package, in Node, with fakes for `chrome.*` |
| Coverage gate | `npm run test:coverage` | The same tests, failing if coverage drops below the thresholds |
| End-to-end | `npm run test:e2e` | The built extension and the built MCP server working together in real Chromium, in real [Firefox](#firefox), and in a [simulated Safari](#safari) |
| Safari app build | `npm run test:safari-app -w agent-browser-bridge-extension` | Apple's converter accepts the built extension and Xcode builds the Safari app. macOS only |

## Unit and contract tests

Tests live next to the code as `*.test.ts` and run with Vitest in a Node environment.

- `packages/server/src/mcp.test.ts` connects a real MCP client to `createMcpServer` over an in-memory transport with a fake bridge. It checks the tool list against the protocol, the published schemas and annotations, the text, JSON and image result formats, and error results.
- `packages/server/src/bridge.test.ts` runs hosts and relays on real local WebSockets. Besides routing, it covers handing the bridge over to a newer server version, including requests in flight and other relays.
- `packages/server/src/launcher.test.ts` drives the self-updating launcher with in-memory fake workers. It covers passing messages through, replaying the handshake to a new version, draining the old worker, routing cancellations, failed upgrades and update check timing. `docs/updates.md` describes the design.
- `packages/extension/src/background/bridgeClient.test.ts` runs `BridgeClient` against a real local WebSocket server with fake timers. It covers the hello handshake, the list of connected agent sessions, request dispatch, error responses, malformed messages, keepalive pings, reconnecting, backoff and waiting for requests in flight. The test uses the `ws` client as the `WebSocket` global because it reports refused connections the way Chrome does on every supported Node version.
- `packages/extension/src/background/update.test.ts` checks that a pending extension update reloads the service worker once requests have finished, or after a minute at most, and that nothing happens in a browser without update events, such as Safari.
- `packages/extension/src/test/` holds in-memory fakes of `chrome.tabs`, `chrome.tabGroups`, `chrome.storage.session` and `chrome.debugger` for the plan and page logic.

## Coverage

`npm run test:coverage` prints a table and writes an HTML report to `coverage/`. Thresholds are set in `vitest.config.ts` a little below the current numbers, so a change that removes tests or adds untested logic fails presubmit. Raise them when coverage rises.

Files that only wire things to the browser are excluded from the unit coverage numbers because the end-to-end suite is what exercises them: the service worker entry, the `chrome.*` handlers, navigation, serialisation, the welcome page, and the server entry points (`index.ts`, `standalone.ts`, `worker.ts` and the process wiring in `autoUpdate.ts`). The end-to-end suite starts the server through the launcher, so it runs that wiring too.

## End-to-end tests

`npm run test:e2e` builds both packages, picks a free port and makes a test copy of `packages/extension/dist` that connects to it (see [Bridge port](#bridge-port)), then for each test file under `e2e/`:

1. starts the built MCP server (`packages/server/dist/index.js`) over stdio with a real MCP client and `AGENT_BROWSER_BRIDGE_PORT` set to that port,
2. launches headless Chromium with the test copy loaded as an unpacked extension,
3. waits for the extension to connect, then drives it only through MCP tool calls against pages served from `e2e/support/fixtures/`.

The tests are grouped by what a user does with the bridge, one folder each, with one folder each for the other browsers. `e2e/support/` holds the shared harness, fixtures, the Firefox harness and the Safari simulation and has no tests.

| Folder | File | What it covers |
| --- | --- | --- |
| `connection/` | `extension.test.ts` | The built manifest and its files, the welcome page, and reconnecting to a new server session. |
| | `status.test.ts` | The status tool, the full tool list for every browser, addressing the browser by instance id, identifying and naming a profile, and Safari and Firefox reported as not connected. |
| | `profiles.test.ts` | Two Chrome profiles connected at once: separate instance ids, asking which one to use, routing calls and staying on the chosen one, addressing a profile by name, and dropping a profile whose browser closes. |
| | `sessions.test.ts` | Several agent sessions sharing one browser: a second session relaying through the first, and the others carrying on when the session hosting the bridge ends. |
| `tabs/` | `tabs.test.ts` | Listing and filtering tabs, grouping, moving, updating, duplicating, closing, waiting for a tab, creating, updating and closing windows, tab plans with undo, and error reporting. |
| | `discard.test.ts` | Discarding tabs, the per-tab failure for a tab that is already discarded, and filtering discarded tabs. It starts Chromium as a plain process instead of through Playwright, because Chromium closes once a tab is discarded while Playwright is attached to the browser. Playwright's attachment also gives discarded tabs new ids, which does not happen otherwise. |
| `page/` | `page.test.ts` | Snapshots, click, hover, typing, keys, scrolling, screenshots, waiting, evaluate, navigation, back and forward after a click and directly after a URL navigation, raw CDP, detaching, and the stale ref hint. |
| | `pageTools.test.ts` | Listing and calling WebMCP tools that `e2e/support/fixtures/tools.html` registers, a throwing tool, an unknown tool, a timeout, and the empty list after navigating away. The harness starts Chromium with `--enable-features=WebMCP` for this. |
| `browserData/` | `history.test.ts` | Searching history, listing visits, listing and restoring recently closed tabs by session id and without one, the empty device list without sync, and an unknown session id. |
| | `browserData.test.ts` | The Reading List, bookmarks, downloads, most visited sites, searching with the default search engine and notifications. Playwright saves downloads under random names in its own folder, so the download test finds its file by URL rather than by name. |
| `chat/` | `chat.test.ts` | The side panel chat: the empty state, the toolbar badge, replies typed in the panel or sent with the send button reaching the agent, the send button staying off for a blank draft, the unread note on other tools, ending the chat, the header action switching from End chat to Remove, the message box growing with the draft, and picking and removing conversations. |
| `ask/` | `ask.test.ts` | Asking the user in a page: the popover's text, confirming and cancelling with real clicks inside its closed shadow root, asking in the active tab, bringing the tab to the front, `navigated` after a navigation, a page script that can neither see the answer nor click for the user, the timeout removing the popover, and one question per tab. |
| `theme/` | `theme.test.ts` | The chat panel and the setup page switching between light and dark with the system colour scheme, and both using the same colours. |
| `localisation/` | `localisation.test.ts` | The setup page in German and in Arabic: translated text, code and links kept inside translated sentences, and the right-to-left layout. |
| `resilience/` | `serverRestart.test.ts` | Killing the MCP server process mid-session: the launcher starts a new one, the agent's next call still reaches the browser, and a tool call the crash cut off is reported as possibly not finished. It needs the launcher, so it does not run against the Claude Desktop bundle. |
| `safari/` | `safari.test.ts` | The built extension in a simulated Safari instead of Chromium. See [Safari](#safari). |
| `firefox/` | four files | The Firefox package in real Firefox. See [Firefox](#firefox). |

Some behaviour is covered only by unit tests, because the end-to-end harness cannot produce it:

- **An extension reloading to install an update.** Chromium does not reload an extension loaded with `--disable-extensions-except`, which the harness needs: after `chrome.runtime.reload()` the extension stays unloaded. `packages/server/src/bridge.test.ts` covers the server holding and repeating calls across a reload over real WebSockets, and `packages/extension/src/background/update.test.ts` and `carryOver.test.ts` cover the extension's side.
- **Handing the bridge over to a newer server version.** Every server in a run is the same build. `bridge.test.ts` covers it.
- **An extension older than the server.** `bridge.test.ts` and `outdated.test.ts` cover the messages.

`npm run test:e2e:mcpb` runs the same suite against the Claude Desktop extension bundle (`packages/server/mcpb-dist/server/index.js`) instead of the npm build. The bundle inlines every dependency, so this catches bundling problems that only show up once the extension connects. Set `E2E_SERVER_ENTRY` to point the suite at any other server entry.

### Bridge port

Release builds connect to port 17373, the server's default. The extension reads the port from `VITE_BRIDGE_PORT` at build time and falls back to 17373 when it is not set, so a release build only changes if that variable is set while building.

`createTestBridge()` in `e2e/support/harness.ts` picks a free port other than 17373. It copies `packages/extension/dist` to a temporary folder and rebuilds only `background.js` into it with `VITE_BRIDGE_PORT` set to that port, using `packages/extension/vite.background.config.ts`, then checks that the rebuilt script contains the new port and not 17373.

`e2e/support/globalSetup.ts` does this once per Vitest run, passes the port and folder to the test files in `E2E_BRIDGE_PORT` and `E2E_EXTENSION_DIR`, and deletes the folder when the run ends. Outside Vitest, as in `npm run store:assets`, `testBridge()` makes its own copy and deletes it when the process exits. `startAgent` starts every server with `AGENT_BROWSER_BRIDGE_PORT` set to that port, and Chromium, Firefox, the simulated Safari and the setup pages opened for Safari and Firefox all load the test copy.

This keeps the tests away from a real agent session on the same machine in both directions. A real browser extension connects only to 17373, so it never reaches a test server, and the test extension connects only to its own port, so it never reaches the real server. The suite therefore runs while an agent session holds 17373, and so do `npm run test:e2e:mcpb` and `npm run store:assets`.

The same two variables run a development build beside a released one by hand:

```bash
VITE_BRIDGE_PORT=17374 npm run build -w agent-browser-bridge-extension
```

```bash
AGENT_BROWSER_BRIDGE_PORT=17374 node packages/server/dist/index.js
```

`npm run e2e:manual:chrome` does this for you, so you can try a change in Chrome by hand before a release. See [Trying a change in Chromium by hand](#trying-a-change-in-chromium-by-hand).

`e2e/support/harness.ts` holds the shared setup. Add fixtures as plain HTML files in `e2e/support/fixtures/`. Put a new test file in the folder for the use case it covers, or start a new folder for a new one. `startHarness` returns `openAnotherProfile()` to launch a second Chromium profile with the extension, and also takes a browser locale, device scale factor, colour scheme and the MCP client name and version the agent reports. The tests use the defaults; the [store asset generator](chrome-web-store.md#store-assets) sets them.

### Stale element refs

A ref from `chrome_page_snapshot` stops working once its element leaves the page. `chrome.debugger.sendCommand` rejects with an `Error` whose message is the CDP error as a JSON string, and `withStaleRefHint` in `packages/extension/src/background/page.ts` matches on that text to replace it with `Element eN no longer exists; take a new chrome_page_snapshot.` These are the messages Chromium returns:

| Situation | Message |
| --- | --- |
| Element removed from the DOM | `{"code":-32000,"message":"Node is detached from document"}` |
| Tab reloaded or navigated to another page | `{"code":-32000,"message":"Node does not have a layout object"}` |
| Element still attached but hidden with `display: none` | `{"code":-32000,"message":"Node does not have a layout object"}` |
| Node already discarded by the browser | `No node found for given backend id` and similar |

A hidden element gets the same hint as a removed one. It is absent from a new snapshot, so the advice still holds. The end-to-end suite covers the first two rows against real Chromium, and the unit tests cover every pattern with the JSON-shaped messages.

### Things to know

- A running agent session does not need to be closed. The files run one at a time and share the run's port and test copy of the extension.
- The test browser cannot resolve any host other than `127.0.0.1`, so nothing leaves the machine, including analytics if your local build has a key.
- Locally you need Playwright's Chromium and Firefox once: `npx playwright install chromium firefox`. Without Firefox, the files under `e2e/firefox/` fail with Playwright's message saying so.
- To run one browser's tests, pass the folder: `npm run test:e2e -- e2e/firefox` or `npm run test:e2e -- e2e/safari`. For Chromium alone, leave the other two out: `npm run test:e2e -- --exclude 'e2e/firefox/**' --exclude 'e2e/safari/**'`. `npm run test:e2e:mcpb` takes the same arguments.
- Presubmit runs these three sets as separate jobs side by side, each against both the npm build and the Claude Desktop bundle: **End-to-end in Chromium**, **End-to-end in Firefox** and **End-to-end in simulated Safari**. The Firefox job installs only Firefox; the Safari job needs Chromium for the setup page.
- To run against an existing build without rebuilding: `npx vitest run --config vitest.e2e.config.ts`.
- To watch the browser, change `headless` to `false` in `e2e/support/harness.ts`, or in `e2e/support/firefox/launch.ts` for Firefox.

## Firefox

`e2e/firefox/` runs as part of `npm run test:e2e` against a real, headless Firefox from Playwright. [firefox.md](firefox.md) describes what the extension does differently there.

### How the extension gets into Firefox

Playwright cannot load an extension into Firefox, and Firefox has no command-line flag for it. `e2e/support/firefox/` does it the way Mozilla's `web-ext run` does:

1. `harness.ts` turns the run's test copy of the extension into a Firefox package with `packageForFirefox` (`packages/extension/src/firefoxPackage.ts`), the same function `npm run build:firefox` uses. So the tests load what a release would ship, apart from the bridge port.
2. `launch.ts` starts Firefox with its remote debugging server on a free port, and with preferences that allow an unsigned add-on and give the extension a known `moz-extension://` address.
3. `remoteDebugging.ts` connects to that port, speaks Firefox's remote debugging protocol and sends `installTemporaryAddon` with the package folder. This is what **Load Temporary Add-on** in `about:debugging` does.
4. The harness waits for the extension to connect to the MCP server, then the tests call the `firefox_*` tools through MCP.

Firefox reaches only `127.0.0.1`: every other address goes to a proxy port where nothing listens. Downloads go to a folder inside the temporary profile.

### What the tests cover

| File | What it covers |
| --- | --- |
| `connection.test.ts` | Connecting as Firefox, the setup page opening on install, the Firefox tool list with no tool Firefox lacks, tool descriptions and parameters in Firefox terms, addressing and naming the instance, Chrome and Safari reported as not connected, the setup page with the Firefox wording, staying connected through 42 idle seconds, reconnecting to a new agent session, and the remote debugging client's packet framing. |
| `tabs.test.ts` | Listing and filtering tabs, including by URLs that name a port, grouping, the refusal to group a pinned tab, moving, updating, duplicating, closing, tab plans with undo, navigating, back and forward and the error at either end of the history, waiting for a tab, discarding with the reason for each tab left loaded, windows, and Firefox's own error messages. |
| `browserData.test.ts` | History search and visits, recently closed tabs timed in milliseconds, restoring by session id and without one, the message when there is nothing to restore, bookmarks under Firefox's folder ids, downloads landing in the download folder, the refused `prompt` conflict action, most visited sites, search and notifications. |
| `ask.test.ts` | Asking the user in a page: the popover appearing inside the viewport, confirming and cancelling, asking in the active tab, bringing the tab to the front, `navigated`, a page script that can neither see the answer nor click for the user, the timeout, one question per tab, and the failure on an extension page. |

### What they cannot do

- **Open extension pages.** Playwright does not see `moz-extension://` pages. The setup page test serves the built page over HTTP to a second Firefox and gives it a stand-in for the extension API, as the Safari test does with Chromium (`e2e/support/servedSetupPage.ts`). It proves Firefox renders the page and picks the Firefox wording, not that the real page talks to the real background script. The tests do check that the real page opened, by its tab's title and address.
- **Click the toolbar button**, for the same reason.
- **Read or click inside the question popover.** It is a closed shadow root, and Firefox has no equivalent of the DevTools protocol calls the Chromium test uses to reach inside. The tests answer with the keyboard instead: Tab until focus enters the popover, then Enter, which Firefox reports as a trusted click (`e2e/support/firefox/askPopover.ts`). The popover's text is checked in Chromium only.
- **See a desktop notification.** Headless Firefox drops it at once, so the test only checks that creating one succeeds without the options Firefox rejects.
- **Tell the keep-awake call from the reconnect alarm.** The idle test passes with either one alone, because the alarm fires every 30 seconds and usually resets Firefox's 30 second idle timer in time. It checks the outcome, that the connection never drops while idle. `bridgeClient.test.ts` and `traits.test.ts` check the keep-awake call itself.

The [manual check](firefox.md#checking-by-hand) covers these before a release.

### Unit tests

| File | What it covers |
| --- | --- |
| `packages/protocol/src/browsers.test.ts` | Which tools each browser has, Firefox's parameters and descriptions, and a contract for every tool of every browser: its description names only that browser's tools. |
| `packages/extension/src/firefoxManifest.test.ts` | The Firefox manifest, with every permission and key checked against MDN's compatibility data for the minimum Firefox version. |
| `packages/extension/src/firefoxPackage.test.ts` | Packaging a build: files copied, only the manifest rewritten, a stale package replaced, and the Chrome build never overwritten. |
| `packages/extension/src/background/firefox/*.test.ts` | Each Firefox override against a fake `chrome`, the port handling for match patterns, and back and forward at the ends of history. |
| `packages/extension/src/background/traits.test.ts` | The per-browser switches: keep-awake, analytics and notification options. |
| `packages/extension/src/background/handlers.test.ts` | A tool the browser lacks is refused before any handler runs, and Firefox overrides exist only for tools Firefox has. |
| `packages/server/src/bridge.test.ts`, `mcp.test.ts`, `ask.test.ts`, `chat.test.ts`, `outdated.test.ts` | The server accepting the `moz-extension://` origin and no look-alike, listing and routing `firefox_*` tools, and its messages when Firefox is or is not connected. |

### Trying a change in Chromium by hand

`npm run e2e:manual:chrome` builds both packages and opens a visible Chromium window with this checkout's extension loaded on the setup page. It uses the same test copy as the suite (`createTestBridge` in `e2e/support/harness.ts`), fixed to port 17374, so it runs beside your normal browser and agent on 17373 without either one reaching the other. The script is `e2e/manual/chrome.ts`.

The extension copy and the browser profile live in `.manual/chrome/`, which git ignores. The profile is kept between runs, so profile names, chats and sign-ins stay. The extension's id is fixed by its folder, so its storage stays too. Run `npm run e2e:manual:chrome -- --fresh` to start with an empty profile.

The script prints the command to add an agent on the same port, for example:

```bash
claude mcp add agent-browser-bridge-dev -e AGENT_BROWSER_BRIDGE_PORT=17374 -e AGENT_BROWSER_BRIDGE_WORKER=1 -- node /path/to/checkout/packages/server/dist/index.js
```

`AGENT_BROWSER_BRIDGE_WORKER=1` runs the local server directly instead of through the [self-updating launcher](updates.md#launcher-and-worker), which would otherwise swap to a newer published version. Rerun the script after a change to rebuild, then restart the agent session so it loads the new server.

It uses Playwright's Chromium, not Google Chrome, because Chrome's release builds no longer accept `--load-extension`. To try the build in your own Chrome, use **Load unpacked** on `.manual/chrome/extension` after one run instead.

## Safari

Safari only loads an extension from a signed app, or from an unsigned one after a person turns on **Allow Unsigned Extensions** and enters their password, and that setting resets when Safari quits. Neither works on a CI machine, so no test drives real Safari. Two checks cover what can be automated, and a [manual check](#checking-real-safari-by-hand) covers the rest.

`safaridriver` on GitHub's macOS runners (Safari 27.2) can load an unpacked extension into an automation session with the WebDriver command `POST /session/{id}/webextension`, so this was tried in November 2026 as a replacement for the manual check. Safari accepted the extension, but its background script did not run reliably: in some runs it ran for a moment and opened a tab, in others it did not run at all, and in no run did a WebSocket connection or a `fetch` from it reach the machine. A non-persistent background page in place of the service worker behaved the same way. The extension never connected to the bridge, so there is no real Safari test. Try again when Safari or `safaridriver` changes; the attempt is in the history of the pull request that added this paragraph.

### Simulated Safari

`e2e/safari/safari.test.ts` runs as part of `npm run test:e2e`, on Linux as well as macOS. It starts the built MCP server like the Chromium tests do, but instead of a browser it uses `e2e/support/safari/simulatedSafari.ts`:

1. It reads `manifest.json` from the test copy of `packages/extension/dist`, turns it into the Safari manifest with `safariManifest` (`packages/extension/src/safariManifest.ts`), and runs the background script as a classic script. It refuses a manifest whose background is a service worker: Safari 27 lists such a worker under **Develop > Web Extension Background Content** but never runs it, so the extension never connects. The Safari build runs the same `background.js` as a non-persistent background page instead.
2. The script gets a `chrome` object that has only what Safari offers: no `chrome.debugger`, `chrome.tabGroups` or `runtime.onUpdateAvailable`, and tabs without `groupId`, `discarded` or `lastAccessed`.
3. Its WebSocket sends a `safari-web-extension://` origin, so the server treats it as Safari.
4. Windows, tabs, page loads, back and forward history, extension storage, alarms and the toolbar button are kept in memory. `fetch` always fails, so nothing leaves the machine.

The tests then call the `safari_*` tools through MCP and compare the results with the simulated browser's own state. They cover connecting as Safari, the setup page opening on install and from the toolbar button, the toolbar icon and title, every Safari tool, naming the Safari instance, and reconnecting to a new agent session.

One test opens the built setup page the way Safari would (`e2e/support/safari/setupPage.ts`). Chromium renders it, but the page gets a `safari-web-extension://` extension URL and its messages go to the simulated Safari's background script. The test checks that the page shows the Safari wording and the connection, and none of the Chrome wording. The setup page marks wording for one browser with `data-browser="chrome"`, `data-browser="safari"` or `data-browser="firefox"`, and `packages/extension/src/settings/browserContent.ts` hides the others. `browserContent.test.ts` checks that every browser has wording in each of those places.

This catches code that Safari cannot run. If the background script reaches for an API the simulation does not have, the test fails and says which one and what MDN knows about it:

```text
The background script failed to start in the simulated Safari: Cannot read properties of undefined (reading 'addListener')
Extension APIs it looked for that the simulated Safari does not offer:
- runtime.onUpdateAvailable: MDN lists it as not supported in Safari
```

When the message says Safari has the API but the simulation does not, add it to the `api` object in `e2e/support/safari/simulatedSafari.ts`. When it says Safari does not support it, guard the call in the extension.

The simulation cannot drift into offering more than Safari does. A test compares every API it offers with MDN's browser compatibility data (the `@mdn/browser-compat-data` package) and fails if one is missing from Safari or newer than `SAFARI_VERSION` in `simulatedSafari.ts`. That constant is the Safari version the extension needs. It is 27 because `tabs.move`, which `safari_tabs_move` uses, arrived in Safari 27. Update the package now and then to pick up MDN's corrections.

What the simulation does not prove: that real Safari behaves the way MDN and the simulation say, how Safari handles website access for tab titles and URLs, how long it keeps the background script alive, and how Safari itself lays out the setup page.

### Safari app build

`npm run test:safari-app -w agent-browser-bridge-extension` needs macOS with Xcode. Presubmit runs it on a macOS runner. `packages/extension/scripts/check-safari-app.mjs`:

1. builds the extension and generates the Xcode project through `npm run build:safari`, without opening Xcode,
2. builds the generated Xcode project with `xcodebuild`, without code signing,
3. checks that the extension bundle inside the app contains the same `background.js` as `packages/extension/dist`, the manifest from `safariManifest`, and the icons and pages,
4. checks that the Xcode project uses the committed app icon, and that the built app's icon includes the 1024 pixel image the App Store asks for,
5. checks that the built app's Info.plist has the bundle identifier, version, App Store category, minimum macOS version and export compliance key the App Store needs.

On GitHub the job summary shows the converter's output, including any manifest keys the installed Safari does not support.

`npm run build:safari` runs `packages/extension/scripts/build-safari.mjs`. Apple's `safari-web-extension-converter` gives the app a bundle identifier made from its name, which does not match the extension's `dev.agentbrowserbridge.app.Extension`, and Xcode refuses to build an extension whose identifier does not start with its app's. The script sets the app's identifier to `dev.agentbrowserbridge.app` after converting, and fails if the project holds any other identifier. It also sets the version, build number, minimum macOS version and App Store keys the release needs; see [Mac App Store releases](safari-app-store.md#how-the-app-is-built).

The converter also builds the app icon by enlarging the extension's 128 pixel icon. The script replaces it with the icon set in `packages/extension/safari-app/AppIcon.appiconset`, which follows the macOS icon shape and has every size up to 1024 pixels, and uses the same artwork for the icon shown in the app's window. `npm run icons -w agent-browser-bridge-extension` draws that set, along with the extension's own icons, from `packages/extension/scripts/render-icons.mjs`. It needs Chrome; set `CHROME_PATH` if it is not in the default macOS location.

This proves the app can be built from a clean checkout. It does not sign, notarise or install the app.

### Checking real Safari by hand

Do this before a Safari release and after changing anything the Safari tools use. Build and run the app as the [README](../README.md#safari) describes, start an agent session, then:

1. Check that the setup page opens and its status turns green, and that the toolbar button shows the connected icon.
2. Ask the agent for `browser_status`. Safari should be listed with the right extension version.
3. Call each tool once: `safari_windows_list`, `safari_windows_create` with URLs and with a `tabId`, `safari_windows_update` with `state` and with bounds, `safari_windows_remove`, `safari_tabs_list`, `safari_tabs_create`, `safari_tabs_navigate` with a URL and with `back`, `safari_tabs_update` with `active`, `pinned` and `muted`, `safari_tabs_duplicate`, `safari_tabs_move`, `safari_tabs_wait_for` with a `url` the tab reaches after you click a link, and `safari_tabs_close`.
4. Check that tab titles and URLs are present. If they are empty, website access has not been granted.
5. Leave Safari idle for a few minutes, then call a tool again to check that the extension is still connected or reconnects.
6. End the agent session and start a new one, and check that Safari reconnects within about 30 seconds.

Build the app inside the repository, for example with Xcode's default derived data or under `packages/extension/safari-release/`. In testing, Safari did not load the background script of the same app built under `/private/tmp`.

If real Safari behaves differently from the simulation, change the simulation to match and add a test for it.
