# Firefox

The extension runs in Firefox 140 and later on the desktop. It is the same code as the Chrome extension, packaged with a different manifest. An agent sees Firefox as a third browser next to Chrome and Safari, with tools named `firefox_*`.

## What works

| Area | Tools |
| --- | --- |
| Windows | `firefox_windows_list`, `_create`, `_update`, `_remove` |
| Tabs | `firefox_tabs_list`, `_create`, `_navigate`, `_wait_for`, `_update`, `_move`, `_duplicate`, `_discard`, `_close` |
| Tab groups | `firefox_tabs_group`, `firefox_tabs_ungroup`, `firefox_tab_groups_list`, `_update`, `_move` |
| Plans | `firefox_plan_apply`, `firefox_plan_undo` |
| History and sessions | `firefox_history_search`, `firefox_history_get_visits`, `firefox_sessions_get_recently_closed`, `firefox_sessions_restore` |
| Bookmarks | `firefox_bookmarks_search`, `_get_recent`, `_get_children`, `_get_sub_tree`, `_create`, `_update`, `_move`, `_remove`, `_remove_tree` |
| Downloads | `firefox_downloads_search`, `_download`, `_show`, `_erase` |
| Other | `firefox_top_sites_get`, `firefox_search_query`, `firefox_notifications_create`, `_clear` |
| Asking the user | `browser_ask_user` with `browser: "firefox"`; see [asking.md](asking.md) |

Firefox does not offer these, because it has no API for them:

- Page control (`page_*` and `cdp_*`). It needs `chrome.debugger`, which Firefox does not have.
- The Reading List.
- Tabs on other signed-in devices (`sessions_get_devices`).
- The chat panel, which is built on Chrome's side panel.

The server does not list a `firefox_` tool for these, and the extension refuses one if it is asked anyway.

Usage analytics are off in Firefox. addons.mozilla.org expects data collection to go through Firefox's own consent prompt, which the extension does not use yet, so the Firefox build sends no events, sets no uninstall survey and hides the analytics setting on the setup page.

## Where Firefox behaves differently

Each difference below was seen in Firefox 155 and has a test. The tool descriptions agents read say the same thing in fewer words.

| Tool | Firefox | What the extension does |
| --- | --- | --- |
| `tabs_list` with `url` | A match pattern that names a port, such as `http://127.0.0.1:3000/*`, matches nothing. A pattern without a port matches every port. | Asks Firefox without the port and filters by port itself. |
| `tabs_group` | Grouping a pinned tab silently unpins it. Chrome refuses. | Refuses, naming the pinned tabs, so the agent unpins on purpose. |
| `tabs_discard` | Returns nothing, and quietly skips the active tab and tabs that are already discarded. | Reads each tab before and after and reports which were discarded and why the others were not. |
| `tabs_navigate` with `back` or `forward` | At either end of the history nothing happens and no error is raised. | Waits two seconds for the tab to move, then fails with "Cannot go back: the tab did not move". |
| `tabs_create`, `tabs_navigate` | `about:`, `file:` and `javascript:` addresses are refused with "Illegal URL". | Passes the error on. |
| `sessions_restore` | Needs a session id. | Without one, looks up the most recently closed tab or window and restores that. |
| `sessions_get_recently_closed` | `lastModified` is in milliseconds. Chrome uses seconds. | Passes it on; the description says so. |
| `history_search` | No `typedCount`. A `startTime` after the `endTime` is an error; Chrome returns an empty list. | Passes both on. |
| `history_get_visits` | No `isLocal`. | Passes it on. |
| `bookmarks_*` | Folder ids are `root________`, `menu________`, `toolbar_____`, `unfiled_____` and `mobile______`. A bookmark created without a parent goes to Other Bookmarks. | The description lists the ids. |
| `downloads_download` | `conflictAction: "prompt"` is not implemented. | The parameter accepts only `uniquify` and `overwrite`. |
| `notifications_create` | `contextMessage`, `requireInteraction` and `silent` make the call fail. | The tool does not have these parameters, and the question notification is sent without them. |
| `windows_create` | `focused: false` is ignored. | The tool does not have the parameter. |

## How it is put together

Shared code does not ask which browser it runs in. Each difference has one home:

| What differs | Where |
| --- | --- |
| Which tools a browser has, what their descriptions and parameters say | `packages/protocol/src/browsers.ts` |
| Which extension origin belongs to which browser | `extensionSchemes` in the same file; the server accepts only these |
| Calls that need different handling in Firefox | `packages/extension/src/background/firefox/handlers.ts`, layered over the shared handlers by `handlersFor(browser)` |
| Match patterns with ports | `packages/extension/src/background/firefox/urlPatterns.ts` |
| Back and forward at the ends of history | `packages/extension/src/background/firefox/history.ts` |
| Yes or no facts about a browser: keeping the background page awake, analytics, notification options | `packages/extension/src/background/traits.ts` |
| The manifest | `packages/extension/src/firefoxManifest.ts` |
| Copying a build into a Firefox package | `packages/extension/src/firefoxPackage.ts` |

`dispatch` in `handlers.ts` refuses a method the browser's list in `browsers.ts` does not have, before any handler runs. A test in `handlers.test.ts` fails when a Firefox override is added for a method Firefox does not offer.

To add a tool to Firefox, add its method to `browserApis.firefox`, try it in real Firefox, and add a variant in `browsers.ts` or an override in `firefox/handlers.ts` for anything that behaves differently. The contract tests in `browsers.test.ts` fail if a Firefox description still names a Chrome tool.

### Manifest

`firefoxManifest` turns the Chrome manifest into the Firefox one:

| Change | Why |
| --- | --- |
| `background.scripts` in place of `background.service_worker` | Firefox runs background scripts as an event page and does not support service workers for extensions. |
| No `debugger`, `readingList` or `sidePanel` permission | Firefox does not have them. |
| `scripting` permission and `<all_urls>` host access | `browser_ask_user` injects its popover with `scripting.executeScript`. |
| `content_security_policy.extension_pages` set to `script-src 'self'` | Firefox's default policy for Manifest V3 adds `upgrade-insecure-requests`, which turns `ws://127.0.0.1` into `wss://`. Nothing answers there, so the extension would never connect. |
| `browser_specific_settings.gecko.id` | Firefox needs a fixed id for Manifest V3. See [Before publishing](#before-publishing). |
| `strict_min_version` 140.0 | Tab groups arrived in 139, and `data_collection_permissions` in 140. |
| `data_collection_permissions` | addons.mozilla.org requires new extensions to declare what data leaves the browser. |
| No `minimum_chrome_version` or `side_panel` | Chrome only. |

`firefoxManifest.test.ts` checks every permission and manifest key against MDN's browser compatibility data for the minimum version, and fails if MDN starts listing one of the dropped permissions as supported, which is the cue to offer that feature in Firefox.

### Staying connected

Firefox suspends an extension's background page after 30 seconds without extension API activity. An open WebSocket and its messages do not count, unlike in Chrome. The reconnect alarm fires every 30 seconds and usually resets that timer just in time, but that is a race. So in Firefox the keepalive that pings the server every 20 seconds also calls `runtime.getPlatformInfo()`, which does count. `keepAwake` in `traits.ts` holds this, and `bridgeClient.test.ts` checks it runs with every ping.

If the page is suspended anyway, the alarm starts it again and it reconnects.

## Building and loading

```bash
npm run build:firefox -w agent-browser-bridge-extension
```

This builds the extension and writes the Firefox package to `packages/extension/dist-firefox/`. To package an existing build without rebuilding, run `node packages/extension/scripts/build-firefox.mjs`.

To load it, open `about:debugging#/runtime/this-firefox` in Firefox, click **Load Temporary Add-on** and choose `packages/extension/dist-firefox/manifest.json`. A temporary add-on is removed when Firefox quits. To keep an unsigned build installed, use Firefox Developer Edition or Nightly with `xpinstall.signatures.required` set to `false` in `about:config`, zip the contents of the folder and install the zip from `about:addons`.

Then connect an agent as the [README](../README.md#2-connect-your-agent) describes. The MCP server must be a version that knows Firefox; see [Release order](#release-order).

`npx web-ext lint --source-dir packages/extension/dist-firefox` runs Mozilla's own checks on the package. It is not part of presubmit. With web-ext 10 in December 2026 it reports no errors and these warnings, all expected:

- `debugger.*` and `sessions.getDevices` are not supported. The shared background script contains the Chrome code for them, and `dispatch` refuses those tools in Firefox before they run.
- Two assignments to `innerHTML` in the question popover (`popover.ts`). Both assign fixed markup; the question's own text is set with `textContent`. A reviewer at addons.mozilla.org may still ask about them.
- A manifest key is not supported by the minimum Firefox for Android version. The extension is for desktop Firefox; choose only the desktop platform when submitting.

## Tests

See [testing.md](testing.md#firefox). In short: unit tests cover each module above with fakes, and `e2e/firefox/` installs the packaged extension into a real Firefox and calls every Firefox tool through the built MCP server.

## Before publishing

The extension is not on addons.mozilla.org yet. Before the first submission, decide these, because they are hard to change later:

- **The add-on id.** `FIREFOX_ADDON_ID` in `firefoxManifest.ts` is `agent-browser-bridge@lanxiao.dev`. Once a version is published under an id, the id cannot change without publishing a new listing.
- **The data declaration.** `data_collection_permissions.required` lists `browsingActivity` and `bookmarksInfo`, because tab titles, URLs, history and bookmarks go to the local MCP server and from there to the agent the user chose. Check this against Mozilla's current definitions when submitting.
- **Source code.** addons.mozilla.org asks for the source of a bundled extension. The repository at the release commit, with `npm ci` and `npm run build:firefox -w agent-browser-bridge-extension`, reproduces the package.

The **Publish Release** workflow attaches `agent-browser-bridge-firefox-<version>.zip` to each GitHub release. That zip is what to upload. It is built with the same analytics key as the Chrome zip, which the Firefox build does not use.

### Release order

An MCP server from before Firefox support refuses the extension's connection, because it does not accept the `moz-extension://` origin. So for the first Firefox release only, publish the npm package before the Firefox extension reaches users. After that, the usual order in [npm-publishing.md](npm-publishing.md#release-order) applies, with addons.mozilla.org as one more store to wait for.

### Checking by hand

The end-to-end tests run Firefox headless with a temporary add-on. Before a release, also check once in a normal Firefox window:

1. The setup page opens after installing and its status turns green once an agent session starts. The toolbar button shows the connected icon, and clicking it opens the setup page.
2. `browser_status` lists Firefox with the right extension version.
3. A tab plan applies and undoes, and the groups look right in the tab bar.
4. `browser_ask_user` shows the popover in a page and a desktop notification, and a mouse click on each button reaches the agent.
5. `firefox_notifications_create` shows a notification.
6. Leave Firefox idle for a few minutes, then call a tool again.
7. End the agent session and start a new one. Firefox reconnects within about 30 seconds.
