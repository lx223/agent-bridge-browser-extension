# agent-browser-bridge-mcp

**Control your own browser with any AI agent you like.**

This is the MCP server for [Agent Browser Bridge](https://lanxiao.dev/agent-bridge-browser-extension/). Together with the browser extension it lets Claude Code, Cursor, VS Code or any other MCP agent work in the Chrome you already have open, with your tabs, your signed-in sites and your history.

![An agent fills in and submits a booking form in a Chrome tab, and the chat beside it lists each step it took](https://lanxiao.dev/agent-bridge-browser-extension/docs/images/pages.png)

## Set up

1. Add the [Agent Browser Bridge extension](https://chromewebstore.google.com/detail/agent-browser-bridge/kmhcfgambmbglmgdjmdlkhcfkfpkddgb) to Chrome, Edge, Brave or another Chromium browser.
2. Add this server to your agent. Node.js 20 or later is required.

For Claude Code:

```bash
claude mcp add agent-browser-bridge -- npx -y agent-browser-bridge-mcp@latest
```

For any other MCP client, add this to its MCP configuration and restart it:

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

The extension's toolbar icon turns green when your agent connects. Then ask it something:

> Organise my open tabs into groups by topic. Show me the plan first.

> Read the failing check on the pull request I have open and fix it in this repo.

> Find the article about Postgres indexes I read last week and open it.

## What your agent gets

- **Tabs and windows.** Find tabs across windows, group, pin, mute, duplicate, move and close them. Preview a grouping plan and undo the last one.
- **Earlier work.** Browsing history, recently closed tabs and the tabs open on your other signed-in devices.
- **What Chrome keeps for you.** Bookmarks, the Reading List, downloads, most visited sites, your default search engine and desktop notifications.
- **Web pages.** Read page structure, take screenshots, click, type, scroll, navigate and call page-provided WebMCP tools, in the pages you are signed in to.
- **A way to reach you.** A chat in Chrome's side panel, and a confirmation popover in the page before it submits, sends, buys or deletes something.

Several agent sessions share one bridge, and each browser profile is addressed by name. Safari has the window and tab tools.

## How it works

Your agent starts this server. The server listens on `127.0.0.1:17373`, and the extension connects to it there. Tool calls go from your agent to the server, then to the extension, which uses the browser's own extension APIs. Nothing goes through a cloud service. Your agent receives the results, so connect only agents you trust.

The server updates itself while running, so `@latest` in your configuration is enough.

## More

- [Website and guides](https://lanxiao.dev/agent-bridge-browser-extension/)
- [Source code](https://github.com/lx223/agent-bridge-browser-extension)
- [Privacy policy](https://lanxiao.dev/agent-bridge-browser-extension/privacy/)

Open source under AGPL-3.0-only.
