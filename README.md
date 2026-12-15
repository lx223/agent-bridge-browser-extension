# Agent Browser Bridge

**Control your own browser with any AI agent you like.**

Claude Code, Cursor, VS Code or any other MCP agent works in the Chrome you already have open, with your tabs, your signed-in sites and your history. It is free and open source, and the bridge runs on your computer.

![An agent fills in and submits a booking form in a Chrome tab, and the chat beside it lists each step it took](docs/images/pages.png)

## Is it for you

It is, if:

- **You already use an AI agent that speaks MCP.** Claude Code, Claude Desktop, Cursor, VS Code, Codex or another client. The bridge gives the agent you have a browser. It is not another assistant to pay for.
- **The work is behind a login.** Dashboards, admin consoles, CI runs, tickets, your inbox. A browser that an automation tool launches starts signed out, with an empty profile. Yours is already signed in.
- **You lose things in tabs.** Dozens of tabs across windows and profiles, and a page from last week that you can't find again.
- **You run more than one agent.** Sessions in different projects, from different agents, share one browser.

It is not, if:

- **You need a headless browser for tests, CI or scraping.** Use Playwright or a similar tool. The bridge drives the browser on your desk, while you are there.
- **You don't use an AI agent yet.** The extension has no model of its own.
- **You want the agent kept away from your accounts.** The agent acts as you, in your browser. To keep it apart, install the extension in a separate browser profile and sign in there only to what the agent should reach.

## What you can ask

Ask in your own words. A few to start with:

### In pages you are signed in to

> Read the failing check on the pull request I have open and fix it in this repo.

> Open my app on localhost:3000, sign up as a new user and tell me where it breaks. Take screenshots.

> Fill in this form from the details in release-notes.md, and ask me before you submit it.

### Across your tabs

> Organise my open tabs into groups by topic. Show me the plan first.

> Close the duplicates and anything I haven't looked at for a week, but ask me first.

![An agent sorts eight open tabs into three named and coloured groups](docs/images/tabs.png)

### From earlier

> Find the article about Postgres indexes I read last week and open it.

> Reopen the tabs I closed by mistake an hour ago.

> What do I have open on my laptop? Open the documentation tabs here.

### For later

> Save these six tabs in a bookmark folder called Flat hunt, then close them.

> Run the deploy, check the status page in Chrome and send me a notification when it is live.

## How it is different

- **It is your browser, not a second one.** Automation tools that launch a browser for the agent start from an empty profile: no tabs, no logins, no history. The bridge connects the agent to the browser you are using.
- **It is not tied to one assistant.** An assistant's own browser extension works with that assistant. The bridge speaks MCP, so the same browser works with Claude Code today and Cursor tomorrow, or with both at once.
- **It reaches more than the page.** Because it is an extension, it can use what Chrome keeps for you: tab groups, history, recently closed tabs, your other devices, bookmarks, the Reading List and downloads. Tools that only speak the DevTools Protocol see pages, not those.
- **You stay in charge.** The agent can ask you to confirm in the page before it submits, sends, buys or deletes. Tab plans can be previewed first and undone afterwards, and you can talk to the agent from Chrome's side panel while it works.

## Install

Setup takes about two minutes: add the extension, then give your agent one line of configuration. Node.js 20 or later is required for the MCP server.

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

![The setup page shows a connected Claude Code session and the profile name Work](docs/images/setup.png)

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

## Everything it can do

In Chrome the agent gets about 60 tools. In Safari it gets the window and tab tools.

- **Organise your real browser.** Find tabs across windows, group, pin, mute, duplicate or unload them, open, focus and close windows, preview an organisation plan and undo the last applied plan.
- **Pick up earlier work in Chrome.** Search browsing history, list recently closed tabs and the tabs open on your other signed-in devices, and reopen them with their back and forward history.
- **Use what Chrome keeps for you.** Search, create and organise bookmarks and the Reading List, find, start and show downloads, see your most visited sites, search with your default search engine, and get a desktop notification when an agent finishes.
- **Act on Chrome pages.** Inspect page structure, take screenshots, click, type, scroll, navigate and call page-provided WebMCP tools.
- **Chat with your agent from Chrome's side panel.** Ask your agent to continue in the browser and keep talking to it there, instead of switching back to its window between steps. See [docs/chat.md](docs/chat.md).
- **Confirm in the page you're looking at.** Before the agent submits, sends, buys or deletes something, it can ask you in a small popover in the tab, and your click goes straight back to it. Works in Chrome and Safari; see [docs/asking.md](docs/asking.md).
- **Share one browser across agents.** Multiple agent processes connect through a shared local bridge, with automatic host failover. The extension lists each agent session with its project, last activity and the browser profiles it used; see [docs/sessions.md](docs/sessions.md).
- **Connect multiple browsers and profiles.** Chrome and Safari can connect together; Chromium profiles and instances are addressed separately. Ask your agent to tell your profiles apart and it shows you a few tabs from each, then names them, so "my Work Chrome" just works. Safari supports tabs and windows; Chrome also supports tab groups, history, sessions, bookmarks, the Reading List, downloads, search, notifications and page control. See [docs/profiles.md](docs/profiles.md).
- **In your language.** The extension's pages follow your browser's language, in every language the Chrome Web Store supports. See [docs/localisation.md](docs/localisation.md).
- **Choose your agent.** Use Cursor, VS Code, Claude Code, Claude Desktop or another MCP client. The extension stays the same when you change agent.

## Safety and privacy

- **It runs on your computer.** The extension talks only to a bridge server on `127.0.0.1`. There is no account and no cloud service in between.
- **Your agent sees what it asks for.** Tab titles, URLs and page contents go to the agent you connect, and from there to its model provider under that provider's terms. Connect only agents you trust.
- **You can see it working.** Chrome shows its debugging banner while the agent controls a page, and the setup page lists every connected agent session.
- **The source is open.** The extension and the server are in this repository under the AGPL-3.0 licence.
- **Analytics are anonymous and optional.** They never include titles, URLs or page contents, and one checkbox on the setup page turns them off. The [privacy policy](PRIVACY.md) has the details.

## Questions

**Is it free?** Yes. It is open source and needs no account.

**Which browsers does it work in?** Chrome, Edge, Brave and other Chromium browsers, from the Chrome Web Store. Safari has the tab and window tools and is built from source until it reaches the Mac App Store.

**Which agents does it work with?** Any MCP client that can start a local server: Claude Code, Claude Desktop, Cursor, VS Code, Codex and others.

**Do I need Node.js?** Yes, version 20 or later, because your agent starts the server with `npx`. Claude Desktop is the exception: its bundle uses the Node.js built into the app.

**Why does it ask for the debugger permission?** Reading a page, clicking and typing go through the Chrome DevTools Protocol, which Chrome only gives to extensions with that permission. Organising tabs, history and bookmarks go through Chrome's ordinary extension APIs.

**Can several agents use it at once?** Yes. They share one local bridge, and the setup page shows each session with its project. See [docs/sessions.md](docs/sessions.md).
