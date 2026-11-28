import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { newRemoteNonce, newRemoteToken, PROTOCOL_VERSION, remoteProof, STATUS_TOOL, type ConsentAskParams, type RemoteGrant } from '@agent-browser-bridge/protocol';
import type { FetchedMetadata } from './clientMetadata.ts';
import { newPairingCode, redirectTarget, redirectUriProblem } from './oauth.ts';
import { RemoteServer } from './remote.ts';

const AGENT_TOKEN = newRemoteToken();
const BROWSER_TOKEN = newRemoteToken();
const ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
const REDIRECT = 'http://127.0.0.1:33418/callback';

type Options = ConstructorParameters<typeof RemoteServer>[0];
type Answer = 'allow' | 'deny' | 'closed' | 'never';

const cleanups: Array<() => Promise<unknown> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
    });
  });

async function startRelay(opts: Partial<Options> = {}, port?: number) {
  const listenPort = port ?? (await freePort());
  const relay = new RemoteServer({
    port: listenPort,
    host: '127.0.0.1',
    version: '9.9.9',
    agentToken: AGENT_TOKEN,
    browserToken: BROWSER_TOKEN,
    publicHost: `127.0.0.1:${listenPort}`,
    failureDelayMs: () => 0,
    ...opts,
  });
  await relay.start();
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await relay.stop();
  };
  cleanups.push(stop);
  return { relay, port: listenPort, base: `http://127.0.0.1:${listenPort}`, stop };
}

interface FakeBrowser {
  ws: WebSocket;
  consents: ConsentAskParams[];
  cancels: string[];
  grants: RemoteGrant[][];
  answer: Answer;
}

async function connectBrowser(relay: RemoteServer, port: number, answer: Answer = 'allow', instanceId = 'profile-1'): Promise<FakeBrowser> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/extension`, { origin: ORIGIN });
  cleanups.push(() => ws.terminate());
  const browser: FakeBrowser = { ws, consents: [], cancels: [], grants: [], answer };
  const relayHost = `127.0.0.1:${port}`;
  const browserNonce = newRemoteNonce();
  await new Promise<void>((resolve, reject) => {
    ws.on('error', reject);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'remoteChallenge') {
        void remoteProof(BROWSER_TOKEN, { role: 'browser', relayHost, relayNonce: msg.nonce, browserNonce }).then((proof) =>
          ws.send(JSON.stringify({ type: 'remoteAuth', nonce: browserNonce, proof })),
        );
      } else if (msg.type === 'remoteWelcome') {
        ws.send(JSON.stringify({ type: 'hello', protocolVersion: PROTOCOL_VERSION, extensionVersion: '0.8.0', userAgent: 'test', browser: 'chrome', instanceId }));
        resolve();
      } else if (msg.type === 'remoteGrants') {
        browser.grants.push(msg.grants);
      } else if (msg.type === 'request') {
        const reply = (result: unknown) => ws.send(JSON.stringify({ type: 'response', id: msg.id, ok: true, result }));
        if (msg.method === 'consent.ask') {
          browser.consents.push(msg.params);
          if (browser.answer !== 'never') reply({ answer: browser.answer });
        } else if (msg.method === 'consent.cancel') {
          browser.cancels.push(msg.params.consentId);
          reply({ removed: false });
        } else {
          reply(msg.method === 'tabs.list' ? [{ id: 1, windowId: 1, title: 'Remote tab', url: 'https://example.com/' }] : null);
        }
      }
    });
  });
  await expect.poll(() => relay.stats().browsers).toBeGreaterThan(0);
  await expect.poll(() => browser.grants.length).toBeGreaterThan(0);
  return browser;
}

const form = (values: Record<string, string>) => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(values).toString(),
});

async function register(base: string, metadata: Record<string, unknown> = {}) {
  const res = await fetch(`${base}/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Test Agent', redirect_uris: [REDIRECT], ...metadata }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { client_id: string }).client_id;
}

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};

interface AuthorizeInput {
  clientId: string;
  challenge: string;
  redirectUri?: string;
  state?: string;
  extra?: Record<string, string>;
}

const authorizeUrl = (base: string, { clientId, challenge, redirectUri = REDIRECT, state = 'xyz', extra = {} }: AuthorizeInput) => {
  const url = new URL(`${base}/oauth/authorize`);
  const params: Record<string, string> = {
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    scope: 'browser',
    resource: `${base}/mcp`,
    ...extra,
  };
  for (const [key, value] of Object.entries(params)) if (value !== '') url.searchParams.set(key, value);
  return url;
};

async function followSignIn(base: string, start: URL, until = 5_000) {
  let res = await fetch(start, { redirect: 'manual' });
  const deadline = Date.now() + until;
  for (;;) {
    if (res.status !== 302) return { res, page: await res.text() };
    const location = new URL(res.headers.get('location')!, base);
    if (!location.href.startsWith(base)) return { res, location };
    const next = await fetch(location, { redirect: 'manual' });
    if (next.status === 200 && Date.now() < deadline) {
      await next.text();
      await new Promise((resolve) => setTimeout(resolve, 50));
      res = await fetch(location, { redirect: 'manual' });
      while (res.status === 200 && Date.now() < deadline) {
        await res.text();
        await new Promise((resolve) => setTimeout(resolve, 50));
        res = await fetch(location, { redirect: 'manual' });
      }
      continue;
    }
    res = next;
  }
}

async function signIn(base: string, clientId: string, input: Partial<AuthorizeInput> = {}) {
  const { verifier, challenge } = pkce();
  const result = await followSignIn(base, authorizeUrl(base, { clientId, challenge, ...input }));
  const code = result.location?.searchParams.get('code');
  expect(code, result.page ?? result.location?.href).toBeTruthy();
  const token = await fetch(`${base}/oauth/token`, form({ grant_type: 'authorization_code', code: code!, code_verifier: verifier, client_id: clientId, redirect_uri: input.redirectUri ?? REDIRECT, resource: `${base}/mcp` }));
  expect(token.status).toBe(200);
  return { tokens: (await token.json()) as { access_token: string; refresh_token: string; expires_in: number; token_type: string; scope: string }, code: code!, verifier };
}

const mcpStatus = (base: string, token: string) =>
  fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'probe', version: '1' } } }),
  }).then(async (res) => {
    await res.text();
    return res.status;
  });

describe('OAuth discovery', () => {
  it('points agents without a token at the protected resource metadata', async () => {
    const { base } = await startRelay();
    const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe(`Bearer realm="agent-browser-bridge", resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", scope="browser"`);
    const wrong = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer nope' }, body: '{}' });
    expect(wrong.headers.get('www-authenticate')).toContain('error="invalid_token"');
  });

  it('answers requests without a token at once, since signing in starts with one', async () => {
    const delays: number[] = [];
    const { base } = await startRelay({ failureDelayMs: (failures) => (delays.push(failures), 0) });
    for (let index = 0; index < 3; index++) await fetch(`${base}/mcp`, { method: 'POST', body: '{}' });
    expect(delays).toEqual([]);
    await fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: 'Bearer wrong' }, body: '{}' });
    expect(delays).toEqual([1]);
  });

  it('publishes resource and authorization server metadata', async () => {
    const { base } = await startRelay();
    for (const path of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource']) {
      const res = await fetch(`${base}${path}`);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(await res.json()).toMatchObject({ resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ['browser'] });
    }
    const server = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
    expect(server).toMatchObject({
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
    const preflight = await fetch(`${base}/oauth/token`, { method: 'OPTIONS' });
    expect(preflight.status).toBe(204);
  });

  it('stays off without a public host', async () => {
    const relay = new RemoteServer({ port: 0, host: '127.0.0.1', version: '1', agentToken: AGENT_TOKEN, browserToken: BROWSER_TOKEN, failureDelayMs: () => 0 });
    const port = await relay.start();
    cleanups.push(() => relay.stop());
    expect((await fetch(`http://127.0.0.1:${port}/.well-known/oauth-authorization-server`)).status).toBe(404);
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', body: '{}' });
    expect(res.headers.get('www-authenticate')).toBe('Bearer realm="agent-browser-bridge"');
  });
});

describe('OAuth sign-in', () => {
  it('asks the browser with a pairing code that the sign-in page also shows', async () => {
    const { relay, port, base } = await startRelay();
    const browser = await connectBrowser(relay, port, 'never');
    const clientId = await register(base);
    const { challenge } = pkce();
    const first = await fetch(authorizeUrl(base, { clientId, challenge }), { redirect: 'manual' });
    expect(first.status).toBe(302);
    const statusUrl = new URL(first.headers.get('location')!, base);
    expect(statusUrl.pathname).toBe('/oauth/authorize/status');
    await expect.poll(() => browser.consents.length).toBe(1);
    const consent = browser.consents[0]!;
    expect(consent).toMatchObject({ client: { name: 'Test Agent' }, redirect: { kind: 'loopback', host: '127.0.0.1:33418' }, relayHost: `127.0.0.1:${port}` });
    expect(consent.client.verifiedHost).toBeUndefined();
    const waiting = await fetch(statusUrl, { redirect: 'manual' });
    expect(waiting.status).toBe(200);
    expect(waiting.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(waiting.headers.get('x-frame-options')).toBe('DENY');
    expect(await waiting.text()).toContain(consent.pairingCode);
  });

  it('issues tokens that work on /mcp and shows the grant to the browser', async () => {
    const { relay, port, base } = await startRelay();
    const browser = await connectBrowser(relay, port);
    const clientId = await register(base);
    const { tokens } = await signIn(base, clientId);
    expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'browser' });
    expect(tokens.access_token).toMatch(/^abb_at_/);
    expect(tokens.refresh_token).toMatch(/^abb_rt_/);
    expect(browser.cancels).toEqual([browser.consents[0]!.consentId]);

    const client = new Client({ name: 'oauth-agent', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }));
    cleanups.push(() => client.close().catch(() => undefined));
    const status = await client.callTool({ name: STATUS_TOOL, arguments: {} });
    expect(JSON.stringify(status)).toContain('profile-1');

    await expect.poll(() => browser.grants.at(-1)?.length).toBe(1);
    expect(browser.grants.at(-1)![0]).toMatchObject({ client: { name: 'Test Agent' }, redirect: { kind: 'loopback' } });
  });

  it('sends the agent back with access_denied when the owner denies', async () => {
    const { relay, port, base } = await startRelay();
    await connectBrowser(relay, port, 'deny');
    const clientId = await register(base);
    const { location } = await followSignIn(base, authorizeUrl(base, { clientId, challenge: pkce().challenge, state: 'abc' }));
    expect(location?.origin + location!.pathname).toBe('http://127.0.0.1:33418/callback');
    expect(Object.fromEntries(location!.searchParams)).toMatchObject({ error: 'access_denied', state: 'abc', iss: base });
  });

  it('denies when every browser closes the consent screen', async () => {
    const { relay, port, base } = await startRelay();
    await connectBrowser(relay, port, 'closed');
    await connectBrowser(relay, port, 'closed', 'profile-2');
    const clientId = await register(base);
    const { location } = await followSignIn(base, authorizeUrl(base, { clientId, challenge: pkce().challenge }));
    expect(location?.searchParams.get('error')).toBe('access_denied');
  });

  it('takes the first answer from several browsers and cancels the rest', async () => {
    const { relay, port, base } = await startRelay();
    const silent = await connectBrowser(relay, port, 'never');
    const owner = await connectBrowser(relay, port, 'allow', 'profile-2');
    const clientId = await register(base);
    await signIn(base, clientId);
    expect(silent.consents).toHaveLength(1);
    expect(owner.consents[0]!.pairingCode).toBe(silent.consents[0]!.pairingCode);
    expect(silent.cancels).toEqual([silent.consents[0]!.consentId]);
  });

  it('says so when no browser is connected', async () => {
    const { base } = await startRelay();
    const clientId = await register(base);
    const res = await fetch(authorizeUrl(base, { clientId, challenge: pkce().challenge }), { redirect: 'manual' });
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('Connect your browser first');
  });

  it('times out sign-ins nobody answers', async () => {
    const { relay, port, base } = await startRelay({ oauthLimits: { pendingMs: 300 } });
    await connectBrowser(relay, port, 'never');
    const clientId = await register(base);
    const { location } = await followSignIn(base, authorizeUrl(base, { clientId, challenge: pkce().challenge }));
    expect(location?.searchParams.get('error')).toBe('access_denied');
  });

  it('limits how many sign-ins can wait at once', async () => {
    const { relay, port, base } = await startRelay();
    await connectBrowser(relay, port, 'never');
    const clientId = await register(base);
    for (let index = 0; index < 3; index++) {
      expect((await fetch(authorizeUrl(base, { clientId, challenge: pkce().challenge }), { redirect: 'manual' })).status).toBe(302);
    }
    const fourth = await fetch(authorizeUrl(base, { clientId, challenge: pkce().challenge }), { redirect: 'manual' });
    expect(fourth.status).toBe(429);
  });

  it('shows an error page instead of redirecting for unknown clients and redirect URIs', async () => {
    const { relay, port, base } = await startRelay();
    const browser = await connectBrowser(relay, port);
    const unknown = await fetch(authorizeUrl(base, { clientId: 'abb_client_missing', challenge: pkce().challenge }), { redirect: 'manual' });
    expect(unknown.status).toBe(400);
    expect(await unknown.text()).toContain('not registered');
    const clientId = await register(base);
    const elsewhere = await fetch(authorizeUrl(base, { clientId, challenge: pkce().challenge, redirectUri: 'https://evil.example/callback' }), { redirect: 'manual' });
    expect(elsewhere.status).toBe(400);
    expect(elsewhere.headers.get('location')).toBeNull();
    expect(browser.consents).toHaveLength(0);
  });

  it('redirects with an error for bad PKCE, scope, response type or resource', async () => {
    const { relay, port, base } = await startRelay();
    const browser = await connectBrowser(relay, port);
    const clientId = await register(base);
    const cases: Array<[Record<string, string>, string]> = [
      [{ code_challenge: '' }, 'invalid_request'],
      [{ code_challenge_method: 'plain' }, 'invalid_request'],
      [{ scope: 'browser admin' }, 'invalid_scope'],
      [{ response_type: 'token' }, 'unsupported_response_type'],
      [{ resource: 'https://other.example/mcp' }, 'invalid_target'],
    ];
    for (const [extra, error] of cases) {
      const res = await fetch(authorizeUrl(base, { clientId, challenge: pkce().challenge, extra }), { redirect: 'manual' });
      expect(res.status).toBe(302);
      const location = new URL(res.headers.get('location')!);
      expect(location.searchParams.get('error')).toBe(error);
      expect(location.searchParams.get('iss')).toBe(base);
    }
    expect(browser.consents).toHaveLength(0);
  });

  it('accepts a loopback redirect on another port', async () => {
    const { relay, port, base } = await startRelay();
    await connectBrowser(relay, port);
    const clientId = await register(base);
    await signIn(base, clientId, { redirectUri: 'http://127.0.0.1:50123/callback' });
  });
});

describe('OAuth tokens', () => {
  it('uses each authorization code once and signs out a grant whose code is replayed', async () => {
    const { relay, port, base } = await startRelay();
    await connectBrowser(relay, port);
    const clientId = await register(base);
    const { tokens, code, verifier } = await signIn(base, clientId);
    const replay = await fetch(`${base}/oauth/token`, form({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId, redirect_uri: REDIRECT }));
    expect(replay.status).toBe(400);
    expect(await replay.json()).toMatchObject({ error: 'invalid_grant' });
    expect(await mcpStatus(base, tokens.access_token)).toBe(401);
  });

  it('checks the PKCE verifier, client and redirect URI', async () => {
    const { relay, port, base } = await startRelay();
    await connectBrowser(relay, port);
    const clientId = await register(base);
    const other = await register(base, { client_name: 'Other' });
    for (const change of [{ code_verifier: pkce().verifier }, { client_id: other }, { redirect_uri: 'http://127.0.0.1:33418/other' }]) {
      const { verifier, challenge } = pkce();
      const { location } = await followSignIn(base, authorizeUrl(base, { clientId, challenge }));
      const res = await fetch(`${base}/oauth/token`, form({ grant_type: 'authorization_code', code: location!.searchParams.get('code')!, code_verifier: verifier, client_id: clientId, redirect_uri: REDIRECT, ...change }));
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe('invalid_grant');
    }
  });

  it('rotates refresh tokens and signs out when an old one comes back', async () => {
    const { relay, port, base } = await startRelay();
    await connectBrowser(relay, port);
    const clientId = await register(base);
    const { tokens } = await signIn(base, clientId);
    const refreshed = await fetch(`${base}/oauth/token`, form({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId }));
    expect(refreshed.status).toBe(200);
    const next = (await refreshed.json()) as { access_token: string; refresh_token: string };
    expect(next.refresh_token).not.toBe(tokens.refresh_token);
    expect(await mcpStatus(base, next.access_token)).toBe(200);
    expect(await mcpStatus(base, tokens.access_token)).toBe(200);

    const reused = await fetch(`${base}/oauth/token`, form({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId }));
    expect(reused.status).toBe(400);
    expect(await mcpStatus(base, next.access_token)).toBe(401);
    const after = await fetch(`${base}/oauth/token`, form({ grant_type: 'refresh_token', refresh_token: next.refresh_token, client_id: clientId }));
    expect(after.status).toBe(400);
  });

  it('expires access tokens', async () => {
    const { relay, port, base } = await startRelay({ oauthLimits: { accessMs: 200 } });
    await connectBrowser(relay, port);
    const { tokens } = await signIn(base, await register(base));
    expect(tokens.expires_in).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(await mcpStatus(base, tokens.access_token)).toBe(401);
  });

  it('revokes a grant through the revocation endpoint or from the browser', async () => {
    const { relay, port, base } = await startRelay();
    const browser = await connectBrowser(relay, port);
    const clientId = await register(base);
    const first = await signIn(base, clientId);
    const revoked = await fetch(`${base}/oauth/revoke`, form({ token: first.tokens.refresh_token, client_id: clientId }));
    expect(revoked.status).toBe(200);
    expect(await mcpStatus(base, first.tokens.access_token)).toBe(401);

    const second = await signIn(base, clientId);
    await expect.poll(() => browser.grants.at(-1)?.length).toBe(1);
    browser.ws.send(JSON.stringify({ type: 'remoteRevoke', grantId: browser.grants.at(-1)![0]!.id }));
    await expect.poll(() => browser.grants.at(-1)?.length).toBe(0);
    expect(await mcpStatus(base, second.tokens.access_token)).toBe(401);
  });

  it('refuses malformed token requests', async () => {
    const { base } = await startRelay();
    const json = await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(json.status).toBe(400);
    const grantType = await fetch(`${base}/oauth/token`, form({ grant_type: 'password', client_id: 'x' }));
    expect(await grantType.json()).toMatchObject({ error: 'unsupported_grant_type' });
    const duplicate = await fetch(`${base}/oauth/token`, { ...form({}), body: 'grant_type=refresh_token&grant_type=refresh_token&client_id=x' });
    expect(await duplicate.json()).toMatchObject({ error: 'invalid_request' });
  });

  it('keeps the agent token working next to OAuth', async () => {
    const { base } = await startRelay();
    expect(await mcpStatus(base, AGENT_TOKEN)).toBe(200);
    expect(await mcpStatus(base, BROWSER_TOKEN)).toBe(401);
  });
});

describe('OAuth clients', () => {
  it('rejects registrations with unsafe redirect URIs', async () => {
    const { base } = await startRelay();
    for (const redirect_uris of [[], ['http://example.com/cb'], ['javascript:alert(1)'], ['https://example.com/cb#frag']]) {
      const res = await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris }) });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe('invalid_redirect_uri');
    }
  });

  it('identifies clients by their metadata document and shows the verified host', async () => {
    const clientId = 'https://agent.example.com/oauth/client.json';
    const fetched: string[] = [];
    const fetchClientMetadata = async (url: URL): Promise<FetchedMetadata> => {
      fetched.push(url.href);
      return { body: { client_id: clientId, client_name: 'Example Agent', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' }, maxAgeMs: 60_000 };
    };
    const { relay, port, base } = await startRelay({ fetchClientMetadata });
    const browser = await connectBrowser(relay, port);
    await signIn(base, clientId);
    await signIn(base, clientId);
    expect(fetched).toEqual([clientId]);
    expect(browser.consents[0]!.client).toEqual({ name: 'Example Agent', verifiedHost: 'agent.example.com' });
  });

  it('refuses metadata documents that name another client', async () => {
    const clientId = 'https://agent.example.com/client.json';
    const { relay, port, base } = await startRelay({
      fetchClientMetadata: async () => ({ body: { client_id: 'https://evil.example/client.json', redirect_uris: [REDIRECT] }, maxAgeMs: 0 }),
    });
    await connectBrowser(relay, port);
    const res = await fetch(authorizeUrl(base, { clientId, challenge: pkce().challenge }), { redirect: 'manual' });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('different client_id');
  });

  it('signs in with the MCP SDK client', async () => {
    const { relay, port, base } = await startRelay();
    await connectBrowser(relay, port);
    let information: OAuthClientInformationMixed | undefined;
    let saved: OAuthTokens | undefined;
    let codeVerifier = '';
    let redirectedTo: URL | undefined;
    const provider: OAuthClientProvider = {
      redirectUrl: REDIRECT,
      clientMetadata: { client_name: 'SDK Agent', redirect_uris: [REDIRECT], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' },
      clientInformation: () => information,
      saveClientInformation: (value) => void (information = value),
      tokens: () => saved,
      saveTokens: (value) => void (saved = value),
      redirectToAuthorization: (url) => void (redirectedTo = url),
      saveCodeVerifier: (value) => void (codeVerifier = value),
      codeVerifier: () => codeVerifier,
    };
    expect(await auth(provider, { serverUrl: `${base}/mcp` })).toBe('REDIRECT');
    const { location } = await followSignIn(base, redirectedTo!);
    expect(await auth(provider, { serverUrl: `${base}/mcp`, authorizationCode: location!.searchParams.get('code')! })).toBe('AUTHORIZED');
    const client = new Client({ name: 'sdk-agent', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { authProvider: provider }));
    cleanups.push(() => client.close().catch(() => undefined));
    expect((await client.listTools()).tools.length).toBeGreaterThan(10);
  });
});

describe('OAuth storage', () => {
  it('keeps grants across restarts in the data directory, without the tokens', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'abb-oauth-'));
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));
    const first = await startRelay({ dataDir });
    await connectBrowser(first.relay, first.port);
    const clientId = await register(first.base);
    const { tokens } = await signIn(first.base, clientId);
    await first.stop();
    await new Promise((resolve) => setTimeout(resolve, 100));
    const file = join(dataDir, 'oauth.json');
    const text = readFileSync(file, 'utf8');
    expect(text).not.toContain(tokens.access_token);
    expect(text).not.toContain(tokens.refresh_token);
    expect(statSync(file).mode & 0o777).toBe(0o600);

    const second = await startRelay({ dataDir }, first.port);
    expect(await mcpStatus(second.base, tokens.access_token)).toBe(200);
    const refreshed = await fetch(`${second.base}/oauth/token`, form({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId }));
    expect(refreshed.status).toBe(200);
  });

  it('refuses to start with a damaged state file', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'abb-oauth-'));
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join(dataDir, 'oauth.json'), '{"version":2}');
    expect(() => new RemoteServer({ port: 0, host: '127.0.0.1', version: '1', agentToken: AGENT_TOKEN, browserToken: BROWSER_TOKEN, publicHost: 'relay.example.com', dataDir })).toThrow(/not a valid OAuth state file/);
  });
});

describe('OAuth helpers', () => {
  it('accepts https, loopback and app redirect URIs only', () => {
    expect(redirectUriProblem('https://claude.ai/api/mcp/auth_callback')).toBeUndefined();
    expect(redirectUriProblem('http://localhost:8080/cb')).toBeUndefined();
    expect(redirectUriProblem('http://[::1]:8080/cb')).toBeUndefined();
    expect(redirectUriProblem('cursor://anysphere.cursor-mcp/oauth/callback')).toBeUndefined();
    expect(redirectUriProblem('http://relay.example.com/cb')).toMatch(/https/);
    expect(redirectUriProblem('javascript:alert(1)')).toMatch(/javascript/);
    expect(redirectUriProblem('data:text/html,hi')).toMatch(/data/);
    expect(redirectUriProblem('https://a.example/#x')).toMatch(/fragment/);
    expect(redirectUriProblem('not a url')).toMatch(/valid/);
  });

  it('describes where a redirect goes', () => {
    expect(redirectTarget('https://claude.ai/cb')).toEqual({ kind: 'web', host: 'claude.ai' });
    expect(redirectTarget('http://127.0.0.1:1234/cb')).toEqual({ kind: 'loopback', host: '127.0.0.1:1234' });
    expect(redirectTarget('cursor://x/cb')).toEqual({ kind: 'app', host: 'cursor' });
  });

  it('makes readable pairing codes', () => {
    const codes = new Set(Array.from({ length: 50 }, newPairingCode));
    for (const code of codes) expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(codes.size).toBeGreaterThan(45);
  });
});
