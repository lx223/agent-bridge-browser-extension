# Capabilities and version compatibility

The extension and the MCP server are released and updated separately, and one server can talk to several browser profiles running different extension versions. Each extension therefore tells the server what it can do when it connects, and the server checks a call against that before sending it.

## What the extension declares

The `hello` message carries a `capabilities` map from each bridge method the extension answers to a revision number:

```json
{
  "type": "hello",
  "protocolVersion": 1,
  "extensionVersion": "0.8.0",
  "browser": "chrome",
  "label": "Chrome",
  "instanceId": "a1b2c3d4",
  "name": "Work",
  "capabilities": { "tabs.list": 1, "tabs.close": 1, "page.click": 1, "chat.send": 1, "ask.show": 1, "instance.setName": 1 }
}
```

The example is shortened; a real map has an entry for every method. The extension builds it in `packages/extension/src/background/capabilities.ts`:

- **Browser.** Safari declares only the tab and window methods in `browserApis.safari`.
- **Optional APIs.** The tools for the Reading List, bookmarks, downloads, top sites, search and notifications are left out when the browser has no such `chrome.*` API.
- **Chat.** The chat methods are declared only where there is a side panel.
- **Asking and naming.** The `ask.*` methods and `instance.setName` are always declared.

Extensions up to 0.7.0 send no map. A map the server cannot read is ignored, and the extension still connects.

## What the server does with it

The server that hosts the bridge checks every tool call in `ExtensionBridge.attempt()` after it has picked the browser instance and before it sends anything. `capabilityProblem()` in `packages/server/src/outdated.ts` decides:

| The instance | The call | Result |
| --- | --- | --- |
| Declares the method at a revision that covers every argument passed | Any | Sent |
| Does not declare the method, and its extension is older than the server | Any | Refused: the extension is older and needs updating |
| Does not declare the method, and its extension is not older | Any | Refused: the tool is not offered in this browser |
| Declares the method at an older revision | Passes an argument added in a later revision | Refused: the argument is named, and the agent is told to call again without it |
| Declares the method at an older revision | Passes only older arguments | Sent |
| Sends no map | Passes an argument added in a later revision | Refused, because every method of such an extension counts as revision 1 |
| Sends no map | Anything else | Sent. If the extension answers `Unknown method`, the server rewrites the error as before; see [updates.md](updates.md#extensions-that-cannot-update-themselves) |

Chat, asking and naming calls are not checked this way yet. They still detect an older extension from its `Unknown method` answer.

The tool list an agent sees stays the same whatever is connected. A tool list belongs to the agent session, and a session can have several instances at different versions, so what one instance can do is reported per instance:

- `browser_status` leaves the map out and adds `missingTools` to an instance that lacks some of the tools the server offers for its browser.
- A refused call is an error result that names the instance's browser, its extension version and the tool or argument.

As a second line of defence, the extension rejects a parameter it does not know with `Invalid params` instead of ignoring it.

## Compatibility between server and extension versions

"New" means a version that has the capability declaration. "Old" means anything up to 0.7.0.

| MCP server | Extension | What happens |
| --- | --- | --- |
| Old | Old | A missing tool is found only when the extension answers `Unknown method`. A parameter the extension does not know is silently ignored. |
| Old | New | Works. The old server ignores `capabilities`. Tools only the new extension has are not offered until the server updates itself. |
| New | Old, 0.4.0 to 0.7.0 | Every method counts as revision 1, so arguments added later are refused before sending. A missing tool is still found from `Unknown method`. |
| New | Old, before 0.4.0 | The same, plus the notice asking the user to restart the browser, because these versions cannot update themselves. |
| New | New, not newer than the server | Full check before sending. Nothing is silently ignored. |
| New | New, newer than the server | Works with every tool the server knows. Methods and revisions the server does not know are ignored. |
| Any | A different `PROTOCOL_VERSION` | The socket is closed. `PROTOCOL_VERSION` covers only the message envelope, so tool changes never bump it. |

When several agent sessions share the bridge, the hosting server does the check for all of them, and the newest server on the machine ends up hosting (see [updates.md](updates.md#handing-the-bridge-over-to-a-newer-server)). A session that relays through an old host gets that host's behaviour until the handover.

## Changing a tool

These rules keep a newer extension compatible with every older server, and let a newer server refuse what an older extension cannot do.

- **A new tool** needs nothing extra. Extensions that have it declare it, and the server refuses it for the others.
- **A new parameter on an existing tool** must be optional and must not have a schema default, because a default would be sent on every call. Raise the tool's `revision` in `toolDefinitions` and record the parameter in `paramsSince`:

  ```ts
  'tabs.list': {
    description: '…',
    params: z.object({ /* … */ openedAfter: z.number().optional() }),
    readOnly: true,
    revision: 2,
    paramsSince: { openedAfter: 2 },
  },
  ```

  A tool without `revision` is at revision 1. `packages/protocol/src/capabilities.test.ts` checks that every entry in `paramsSince` is optional, has no default and is not newer than the tool's revision.
- **A change that an older caller could not survive**, such as removing a parameter or changing what a result means, needs a new method name. A revision only ever adds.

## Call flow examples

Each example follows one tool call from the agent to the browser. The versions and the `openedAfter` parameter are made up for illustration.

### A call that goes through

Chrome profile "Work" runs extension 0.8.0, the server is 0.8.0, and the agent calls `chrome_tabs_list` with `{ "instance": "Work", "pinned": true }`.

1. The tool handler in `packages/server/src/mcp.ts` waits for any Chrome instance that is reconnecting, then asks `InstanceSelector` for `Work`. The name matches instance `a1b2c3d4`, which becomes this session's Chrome instance.
2. `ExtensionBridge.request('chrome', 'tabs.list', { pinned: true }, agent, 'a1b2c3d4')` picks that instance's socket.
3. `capabilityProblem()` finds `"tabs.list": 1` in the instance's map and no argument newer than revision 1.
4. The server sends `{ "type": "request", "id": "…", "method": "tabs.list", "params": { "pinned": true } }`.
5. The extension validates the parameters, rejecting unknown ones, runs the handler and answers `{ "type": "response", "id": "…", "ok": true, "result": [ … ] }`.
6. The agent gets the tabs, followed by `Browser instance: "Work" (Chrome, a1b2c3d4)`.

### A tool the browser does not have

A second profile runs the same extension 0.8.0 in a Chromium browser, labelled Edge here, that has no `chrome.readingList`. Its map has no `readingList.*` entries. The agent calls `chrome_reading_list_query` with `{ "instance": "e5f6a7b8" }`.

1. Steps 1 and 2 are as above, for instance `e5f6a7b8`.
2. `capabilityProblem()` finds no `readingList.query` in the map. The extension is not older than the server, so the cause is the browser.
3. Nothing is sent. The agent gets the error `The Edge extension (version 0.8.0) does not offer chrome_reading_list_query in this browser.`
4. `browser_status` shows the same thing ahead of time: that instance has `"missingTools": ["chrome_reading_list_query", "chrome_reading_list_add_entry", …]`, and the Work profile has no `missingTools`.

### An argument the extension is too old for

Server 0.9.0 adds `openedAfter` to `tabs.list` at revision 2. The Work profile still runs 0.8.0 and declares `"tabs.list": 1`. The agent calls `chrome_tabs_list` with `{ "openedAfter": 1765756800000 }`.

1. The session already uses Work, so the call goes to `a1b2c3d4` without an `instance` argument.
2. `capabilityProblem()` sees that `openedAfter` needs revision 2 and the instance declared revision 1.
3. Nothing is sent. The agent gets `The Chrome extension is version 0.8.0, older than this server (0.9.0), and does not support the openedAfter argument of chrome_tabs_list. Nothing was sent to the browser. Ask the user to quit and reopen Chrome, which installs the waiting extension update. Until then, call chrome_tabs_list without it.`
4. The same call without `openedAfter` goes through, as does the full call to another profile that already runs 0.9.0.

Before this check, the 0.8.0 extension would have dropped `openedAfter` and returned every tab, and the agent would have had no way to tell.

### An extension that declares nothing

A profile runs extension 0.7.0, which sends no map, and the server is 0.9.0. The agent calls a tool that 0.7.0 does not have.

1. `capabilityProblem()` has no map, so it only checks arguments, and none of them is newer than revision 1.
2. The call is sent. The extension answers `Unknown method: …`.
3. The server replaces that error with one that names both versions and the tool, and asks the user to restart the browser.

With `openedAfter` from the previous example, the same profile is refused before sending, because an extension without a map counts as revision 1.

### Two agent sessions

Claude Code started first and hosts the bridge. Cursor started second and relays through it. Cursor's agent calls `chrome_reading_list_query` for the Edge profile.

1. Cursor's server selects the instance and forwards the request to the host over the relay connection.
2. The host picks the socket and runs `capabilityProblem()`, exactly as for its own agent.
3. The host answers the relay with the error, and Cursor's agent gets the same message as in the second example.
