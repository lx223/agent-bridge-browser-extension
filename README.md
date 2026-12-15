# Agent Browser Bridge

**Control your own browser with any AI agent you like.**

## Why use it

Connect your MCP-compatible agent to the browser you already use, with your existing tabs and signed-in sessions.

- **Organise your real browser.** Find tabs across windows, group, pin, mute, duplicate or unload them, open, focus and close windows, preview an organisation plan and undo the last applied plan.
- **Pick up earlier work in Chrome and Firefox.** Search browsing history, list recently closed tabs and reopen them with their back and forward history. Chrome also lists the tabs open on your other signed-in devices.
- **Use what your browser keeps for you.** In Chrome and Firefox, search, create and organise bookmarks, find, start and show downloads, see your most visited sites, search with your default search engine, and get a desktop notification when an agent finishes. Chrome adds the Reading List.
- **Act on Chrome pages.** Inspect page structure, take screenshots, click, type, scroll, navigate and call page-provided WebMCP tools.
- **Chat with your agent from Chrome's side panel.** Ask your agent to continue in the browser and keep talking to it there, instead of switching back to its window between steps. See [docs/chat.md](docs/chat.md).
- **Confirm in the page you're looking at.** Before the agent submits, sends, buys or deletes something, it can ask you in a small popover in the tab, and your click goes straight back to it. Works in Chrome, Safari and Firefox; see [docs/asking.md](docs/asking.md).
- **Share one browser across agents.** Multiple agent processes connect through a shared local bridge, with automatic host failover. The extension lists each agent session with its project, last activity and the browser profiles it used; see [docs/sessions.md](docs/sessions.md).
- **Connect multiple browsers and profiles.** Chrome, Safari and Firefox can connect together; Chromium profiles and instances are addressed separately. Ask your agent to tell your profiles apart and it shows you a few tabs from each, then names them, so "my Work Chrome" just works. Safari supports tabs and windows. Firefox adds tab groups, tab plans, history, sessions, bookmarks, downloads, search and notifications; see [docs/firefox.md](docs/firefox.md). Chrome also supports the Reading List, page control and the chat panel. See [docs/profiles.md](docs/profiles.md).
- **In your language.** The extension's pages follow your browser's language, in every language the Chrome Web Store supports. See [docs/localisation.md](docs/localisation.md).
- **Choose your agent.** Use Cursor, VS Code, Claude Code or another MCP client. The bridge runs locally. Your chosen agent can receive browser data and act in signed-in pages, so connect only agents you trust. Optional usage analytics can be disabled in extension settings; see the [privacy policy](PRIVACY.md).

## Install

Node.js 20 or later is required for the MCP server.

### 1. Install the Chrome extension

Add [Agent Browser Bridge from the Chrome Web Store](https://chromewebstore.google.com/detail/agent-browser-bridge/kmhcfgambmbglmgdjmdlkhcfkfpkddgb). Edge, Brave and other Chromium browsers install it from the same listing; Edge first asks you to allow extensions from other stores.

The setup page opens automatically. To reopen it, click the toolbar icon to open the side panel, then click the gear button.

To try a release before it reaches the store, download the extension ZIP from [GitHub Releases](https://github.com/lx223/agent-bridge-browser-extension/releases) and unzip it, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select the unzipped folder. An unpacked copy does not update itself, so remove it when you switch to the store version.

### 2. Connect your agent

Use the setup page's install buttons for **Cursor** or **VS Code**.

Or copy the setup page's **agent setup prompt** and paste it into your agent. It checks for Node.js and then adds the MCP server to the agent's own configuration.

For **Claude Code**, run:

```bash
claude mcp add agent-browser-bridge -- npx -y agent-browser-bridge-mcp@latest
```

For **Claude Desktop**, download [`agent-browser-bridge.mcpb`](https://github.com/lx223/agent-bridge-browser-extension/releases/latest/download/agent-browser-bridge.mcpb) from the latest release and open it. Claude Desktop installs it as an extension and runs it with its built-in Node.js, so you do not need Node.js installed.

For **another MCP client**, add this to its MCP configuration and restart the client:

```json
{
  "mcpServers": {
    "agent-browser-bridge": {
      "command": "npx",
      "args": ["-y", "agent-browser-bridge-mcp@latest"]
    }
  }
}
```

The setup page and toolbar indicator turn green when an agent connects. Try asking it to list your Chrome tabs.

The extension and the server update themselves while running, so you don't need to restart your browser or agent after a release. See [docs/updates.md](docs/updates.md).

### Safari

The Safari extension is being prepared for the Mac App Store; see [docs/safari-app-store.md](docs/safari-app-store.md). Until it is published, build the macOS app from source with Xcode installed:

```bash
git clone https://github.com/lx223/agent-bridge-browser-extension.git
cd agent-bridge-browser-extension
npm ci
npm run build:safari -w agent-browser-bridge-extension
```

Open the generated project in `packages/extension/safari/` with Xcode, select the macOS scheme and run it. In Safari, enable **Settings > Advanced > Show features for web developers**, choose **Develop > Allow Unsigned Extensions**, and enable Agent Browser Bridge under **Settings > Extensions**. Allow website access so Safari can read tab titles and URLs, then connect your agent as above.

### Firefox

The Firefox extension is not on addons.mozilla.org yet. Until it is, build it from source. It needs Firefox 140 or later:

```bash
git clone https://github.com/lx223/agent-bridge-browser-extension.git
cd agent-bridge-browser-extension
npm ci
npm run build:firefox -w agent-browser-bridge-extension
```

In Firefox, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and choose `packages/extension/dist-firefox/manifest.json`. Firefox removes a temporary add-on when it quits. Then connect your agent as above. [docs/firefox.md](docs/firefox.md) lists what works in Firefox and what does not.
