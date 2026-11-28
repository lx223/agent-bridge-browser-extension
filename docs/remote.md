# Remote access

Normally your agent starts the MCP server on the same computer as your browser, and the extension connects to it at `127.0.0.1`. Remote access lets agents somewhere else use your browser, such as an agent on another computer or a cloud agent. You run a relay server, your browser connects to it, and agents connect to it with a token.

```
Agent anywhere ──HTTPS, MCP, agent token──▶ relay ◀──WebSocket, browser token proof── your browser
```

The browser opens the connection to the relay, so it works behind home routers and firewalls without opening ports.

The relay serves one person: you configure it with two secrets, and everyone who has them shares the same browsers. Agents that support OAuth can sign in instead of using the agent token, and you approve each sign-in in your browser. See [Sign in with OAuth](#sign-in-with-oauth).

| Secret | Who uses it | How |
| --- | --- | --- |
| Agent token | Your agents | Sent as `Authorization: Bearer <token>` on every request to `/mcp`. |
| Browser token | Your browser | Entered on the extension's setup page. The extension proves it knows it; the token itself never crosses the network. |

Keep them apart: an agent never needs the browser token, and the browser never needs the agent token. Anyone with the agent token can use your browser as you, so treat it like a password.

## Run a relay

Create the two tokens:

```bash
npx -y agent-browser-bridge-mcp@latest tokens > relay.env
```

`relay.env` now holds `AGENT_BROWSER_BRIDGE_AGENT_TOKEN` and `AGENT_BROWSER_BRIDGE_BROWSER_TOKEN`, each 32 random bytes. Keep the file private, for example with `chmod 600 relay.env`.

Start the relay with them in its environment:

```bash
set -a; . ./relay.env; set +a
npx -y agent-browser-bridge-mcp@latest http --port 8080 --public-host relay.example.com
```

| Option | Default | Meaning |
| --- | --- | --- |
| `--port` | `$PORT`, else `8080` | Port to listen on. |
| `--host` | `$HOST`, else `127.0.0.1` | Address to listen on. Use `0.0.0.0` in a container. |
| `--public-host` | `$AGENT_BROWSER_BRIDGE_PUBLIC_HOST` | The host name browsers use to reach the relay, such as `relay.example.com`, with the port if it is not the default. See [How the browser and relay check each other](#how-the-browser-and-relay-check-each-other). Without it the relay uses the request's `Host` header and logs a warning. |
| `--extension-id` | `$AGENT_BROWSER_BRIDGE_EXTENSION_ID` | Only accept browsers running this extension id. |
| `--data-dir` | `$AGENT_BROWSER_BRIDGE_DATA_DIR` | Directory that keeps OAuth sign-ins across restarts. Needs `--public-host`. |

| Environment variable | Meaning |
| --- | --- |
| `AGENT_BROWSER_BRIDGE_AGENT_TOKEN` | The agent token. |
| `AGENT_BROWSER_BRIDGE_BROWSER_TOKEN` | The browser token. |
| `AGENT_BROWSER_BRIDGE_AGENT_TOKEN_FILE`, `AGENT_BROWSER_BRIDGE_BROWSER_TOKEN_FILE` | Read the token from a file instead, such as a Docker secret. Set either the variable or the file, not both. |

The relay refuses to start if either token is missing, shorter than 32 characters, has spaces around it, or if the two are the same. Tokens are read from the environment or files only, never from command-line flags, which other users on the machine can see.

Without a command, or with `stdio`, the server runs as before for a local agent.

The relay serves:

| Path | Used by |
| --- | --- |
| `/extension` | Browsers, over WebSocket. |
| `/mcp` | Agents, over MCP Streamable HTTP. |
| `/healthz` | Health checks. Returns `{"ok":true}` and nothing else. |
| `/.well-known/…`, `/oauth/…` | OAuth sign-in, when `--public-host` is set. |

It keeps everything in memory and stores nothing on disk, except OAuth sign-ins when `--data-dir` is set. One process holds every browser connection, so run a single instance.

### Docker

`packages/server/Dockerfile` builds an image that runs the relay on port 8080 as an unprivileged user. Build it from the repository root:

```bash
docker build -f packages/server/Dockerfile -t agent-browser-bridge-relay .
```

```bash
docker run -d --restart unless-stopped --env-file relay.env -e AGENT_BROWSER_BRIDGE_PUBLIC_HOST=relay.example.com -p 127.0.0.1:8080:8080 agent-browser-bridge-relay
```

Publishing the port on `127.0.0.1` keeps it reachable only through the HTTPS proxy on the same machine.

### Fly.io

`fly.toml` at the repository root runs the relay on [Fly.io](https://fly.io) in Frankfurt (`fra`) on one `shared-cpu-1x` machine with 256 MB, built from `packages/server/Dockerfile`. Fly terminates HTTPS and forwards WebSockets, so no other proxy is needed. The machine stays running, because browsers keep a connection open to it.

Create the app, store the tokens and the public host as secrets, and deploy one machine. Pick your own app name, since names are global:

```bash
fly apps create my-relay
```

```bash
npx -y agent-browser-bridge-mcp@latest tokens > relay.env
```

```bash
echo "AGENT_BROWSER_BRIDGE_PUBLIC_HOST=my-relay.fly.dev" >> relay.env
```

```bash
fly secrets import --stage -a my-relay < relay.env
```

```bash
fly deploy -a my-relay --ha=false
```

`--ha=false` keeps it to one machine, which the relay needs because one process holds every browser connection. The relay address is then `https://my-relay.fly.dev`. To use another region, change `primary_region` in `fly.toml`.

Behind Fly's proxy every connection comes from the proxy's address, so failed attempts from everyone are counted together, as described under [Failed attempts](#failed-attempts).

### HTTPS

Browsers and agents must reach the relay over HTTPS. The extension refuses relay addresses that are not `https://`, except `localhost`, `127.0.0.1` and `[::1]` for testing. Put the relay behind something that terminates TLS and forwards WebSockets:

- Caddy on the same machine gets and renews a certificate by itself:

  ```
  relay.example.com {
      reverse_proxy 127.0.0.1:8080
  }
  ```

- Cloudflare in front of the machine, with the DNS record proxied. Set SSL/TLS to **Full (strict)**: the Flexible mode sends traffic from Cloudflare to the machine unencrypted.

Long agent calls, such as waiting for a chat reply, keep a request open for up to about ten minutes. Set the proxy's read timeout above that.

## Sign in with OAuth

With `--public-host` set, the relay is also an OAuth 2.1 authorization server for its own `/mcp` address, as the MCP authorization specification describes. Agents that only connect to remote servers through OAuth, such as Claude.ai custom connectors, can then use the relay with nothing but its address: `https://relay.example.com/mcp`.

When an agent signs in:

1. The agent opens the relay's sign-in page in your web browser. The page shows a pairing code, such as `K7QF-2M9X`.
2. Every browser connected to the relay opens an Agent Browser Bridge tab asking you to approve the sign-in. It shows the app's name, the domain that vouches for it if there is one, where the sign-in returns to, and the same pairing code.
3. Check that the codes match, then choose **Allow**. The sign-in page sends you back to the agent, which is now signed in.

If the codes differ, or you did not start a sign-in, choose **Deny**: someone else started it. Closing the tab counts as not answering. With no browser connected, the sign-in page says so and nothing can be approved. A sign-in waits five minutes for an answer.

Each signed-in agent appears under **Signed-in agents** on the setup page, with when it was approved and last used, and a **Sign out** button. Signing out ends that agent's access at once and leaves the others signed in. The agent token keeps working next to OAuth.

| What | How |
| --- | --- |
| Access tokens | Last an hour. Agents renew them with a refresh token. |
| Refresh tokens | Change on every use and expire after 30 days without use. If an old one is used again, the relay signs that agent out, because the token was copied. |
| Apps | Identified by a client metadata document at an `https://` address, which the relay fetches, or registered with Dynamic Client Registration. They return to an `https://` address, a loopback address such as `http://127.0.0.1:33418`, or an app's own scheme, such as `cursor://`. |
| Storage | In memory, so a restart signs every OAuth agent out. With `--data-dir`, the relay keeps apps and sign-ins in `oauth.json` there, readable only by its own user. The file holds hashes of tokens, never the tokens. The directory must be writable by the user the relay runs as, which is `node` in the Docker image. |

The relay fetches client metadata documents only from public addresses on the standard HTTPS port, without following redirects, for at most 5 seconds and 16 KB.

See [relay-oauth.md](relay-oauth.md) for the design.

## Turn it on in the browser

1. Open the extension's setup page and find **Remote access**.
2. Switch on **Let agents reach this browser through a relay**.
3. Enter the relay address, such as `https://relay.example.com`, and the browser token. The status turns green once the browser is connected.

The extension keeps the browser token in this browser profile's local extension storage. It is not synced to other devices.

## Connect an agent

Agents that support OAuth only need the relay's MCP address, such as `https://relay.example.com/mcp`: add it as a remote MCP server and approve the sign-in in your browser, as described under [Sign in with OAuth](#sign-in-with-oauth).

For other agents, put the agent token in the agent's environment as `AGENT_BROWSER_BRIDGE_AGENT_TOKEN`, then add the relay. The setup page shows both commands with your relay address filled in. For Claude Code:

```bash
claude mcp add --transport http agent-browser-bridge-remote https://relay.example.com/mcp --header "Authorization: Bearer $AGENT_BROWSER_BRIDGE_AGENT_TOKEN"
```

For agents configured with JSON, the setup page shows a config that reads the token from the environment, so the token does not end up in a file you might commit:

```json
{
  "mcpServers": {
    "agent-browser-bridge-remote": {
      "type": "http",
      "url": "https://relay.example.com/mcp",
      "headers": { "Authorization": "Bearer ${AGENT_BROWSER_BRIDGE_AGENT_TOKEN}" }
    }
  }
}
```

Check how your agent expands environment variables in its configuration; if it does not, paste the token in a configuration file that stays out of version control.

Agents that connect this way get the same tools as a local agent, including the chat panel and questions in the page. They appear under **Remote access** on the setup page while they are connected.

A build of the extension can suggest a relay address: set `VITE_RELAY_URL` when building.

## Security

### How the browser and relay check each other

When the browser connects to `/extension`:

1. The relay checks that the WebSocket comes from a browser extension (`chrome-extension://` or `safari-web-extension://`, or exactly the configured `--extension-id`). Web pages cannot open it.
2. The relay sends a random 256-bit challenge.
3. The browser answers with its own random nonce and an HMAC-SHA256, keyed with the browser token, over the role `browser`, the relay's host name, the relay's challenge and its own nonce.
4. The relay computes the same HMAC and compares in constant time. On a mismatch it closes the connection.
5. The relay answers with the HMAC for the role `relay` over the same values. The browser checks it before it introduces itself or answers any request. A relay that cannot produce it does not know the browser token, and the setup page says the relay could not prove it knows the token.

So:

- The browser token never crosses the network, and neither side can be replayed into a later connection, because both nonces change every time.
- A server that is not your relay learns nothing it can use and gets no access to your browser.
- Each proof covers the host name the browser connected to. If someone gets you to enter their address and quietly forwards your connection to your real relay, the proofs no longer match, as long as the relay knows its own name. Set `--public-host` for that: without it the relay uses the `Host` header, which a forwarding server can set.

### Agents

- Every request to `/mcp` must carry the agent token, including requests within an existing MCP session; a session id alone is not enough.
- Tokens are compared in constant time and never logged.
- The browser token is not accepted as an agent token.
- OAuth access tokens are only accepted for this relay's `/mcp` address, and only from the `Authorization` header. Failed sign-ins and token requests count as failed attempts.

### Failed attempts

Each failed agent request or browser handshake from an address makes the next failure from it wait longer: 250 ms, then doubling up to 10 seconds, for ten minutes after the last failure. Requests with the right token are never slowed. At most 100 failures wait at once; further ones are dropped immediately. The relay logs the first rejection from each address and then every tenth, hundredth and so on, with the address but never the token.

Behind a proxy every request comes from the proxy's address, so failures are counted together; the right token still goes straight through.

With OAuth on, a request to `/mcp` without any token is answered at once and not counted, because that is how an agent learns where to sign in. Wrong tokens, sign-ins for unknown apps or redirect addresses, and failed token requests are counted.

### Limits

16 browsers, 64 agent sessions (the least recently used one closes when another starts), agent sessions end after an hour without requests, 4 MB per agent request, 32 MB per browser message, 10 seconds to finish the handshake, 20 seconds to send request headers and 60 seconds to send a request body.

### Responses

Every HTTP response carries `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`. Errors never echo tokens, and `/healthz` does not reveal the version.

### What the relay can see

The relay passes the agent's requests to the browser and the browser's answers back, so it handles everything the agent reads: tab titles and URLs, history, bookmarks, page contents and screenshots. Run it yourself. It does not store any of it.

The setup page's privacy section says when remote access is on and which relay the browser connects to.

### Rotating tokens

Generate new tokens with `agent-browser-bridge-mcp tokens`, restart the relay with them, enter the new browser token on the setup page and update the agent token wherever your agents read it. Agents and browsers using the old tokens are turned away from then on.

## Not yet supported

- Several people on one relay. A relay has one agent token and one browser token, and one owner who approves OAuth sign-ins.
- Separate agent tokens. Agents that need to be signed out one at a time should sign in with OAuth.
