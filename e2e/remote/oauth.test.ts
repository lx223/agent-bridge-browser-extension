import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENT_TOKEN_ENV, BROWSER_TOKEN_ENV, newRemoteToken, STATUS_TOOL } from '@agent-browser-bridge/protocol';
import { startHarness, type BridgeStatus, type Harness } from '../support/harness.ts';

const RELAY_ENTRY = resolve(import.meta.dirname, '../../packages/server/dist/index.js');
const AGENT_TOKEN = newRemoteToken();
const BROWSER_TOKEN = newRemoteToken();
const REDIRECT = 'http://127.0.0.1:33418/callback';

let harness: Harness;
let relay: ChildProcess;
let relayUrl: string;
let relayLog = '';
let setup: Page;
const agents: Client[] = [];

const freePort = () =>
  new Promise<number>((done) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => done(typeof address === 'object' && address ? address.port : 0));
    });
  });

async function startRelay(port: number) {
  const child = spawn(process.execPath, [RELAY_ENTRY, 'http', '--port', String(port), '--public-host', `127.0.0.1:${port}`], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, [AGENT_TOKEN_ENV]: AGENT_TOKEN, [BROWSER_TOKEN_ENV]: BROWSER_TOKEN },
  });
  await new Promise<void>((done, fail) => {
    child.stderr!.on('data', (chunk: Buffer) => {
      relayLog += chunk.toString();
      if (relayLog.includes('Relay listening on')) done();
    });
    child.once('exit', (code) => fail(new Error(`Relay exited with ${code}: ${relayLog}`)));
  });
  return child;
}

function oauthAgent() {
  let information: OAuthClientInformationMixed | undefined;
  let tokens: OAuthTokens | undefined;
  let verifier = '';
  let authorization: URL | undefined;
  const provider: OAuthClientProvider = {
    redirectUrl: REDIRECT,
    state: () => 'e2e-state',
    clientMetadata: { client_name: 'E2E OAuth Agent', redirect_uris: [REDIRECT], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' },
    clientInformation: () => information,
    saveClientInformation: (value) => void (information = value),
    tokens: () => tokens,
    saveTokens: (value) => void (tokens = value),
    redirectToAuthorization: (url) => void (authorization = url),
    saveCodeVerifier: (value) => void (verifier = value),
    codeVerifier: () => verifier,
  };
  return { provider, authorizationUrl: () => authorization! };
}

async function openSignIn(url: URL) {
  const signIn = await harness.context.newPage();
  const callback = new Promise<URL>((done) => {
    void signIn.route(`${REDIRECT}**`, (route) => {
      done(new URL(route.request().url()));
      void route.fulfill({ status: 200, contentType: 'text/plain', body: 'Signed in' });
    });
  });
  const before = new Set(harness.context.pages());
  await signIn.goto(url.href);
  const code = (await signIn.textContent('.code'))!.trim();
  let consent: Page | undefined;
  await expect.poll(() => (consent = harness.context.pages().find((page) => !before.has(page) && page.url().includes('/src/consent/index.html')))).toBeTruthy();
  await consent!.waitForSelector('#request:not([hidden])');
  return { signIn, consent: consent!, code, callback };
}

beforeAll(async () => {
  const port = await freePort();
  relay = await startRelay(port);
  relayUrl = `http://127.0.0.1:${port}`;
  harness = await startHarness();
  setup = await harness.context.newPage();
  await setup.goto(`chrome-extension://${harness.extensionId}/src/welcome/index.html`);
  await setup.check('#remote-enabled');
  await setup.fill('#remote-address', relayUrl);
  await setup.press('#remote-address', 'Tab');
  await setup.fill('#remote-browser-token', BROWSER_TOKEN);
  await setup.press('#remote-browser-token', 'Tab');
  await setup.waitForSelector('#remote-status[data-state="connected"]');
});

afterAll(async () => {
  await Promise.all(agents.map((agent) => agent.close().catch(() => {})));
  await harness?.close();
  relay?.kill();
});

describe('signing an agent in to the relay with OAuth', () => {
  it('signs in once the owner allows it in the extension, and signs out from the setup page', async () => {
    const { provider, authorizationUrl } = oauthAgent();
    expect(await auth(provider, { serverUrl: `${relayUrl}/mcp` })).toBe('REDIRECT');
    const { signIn, consent, code, callback } = await openSignIn(authorizationUrl());
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect((await consent.textContent('#code'))!.trim()).toBe(code);
    expect(await consent.textContent('#request')).toContain('E2E OAuth Agent');
    expect(await consent.isVisible('#local-warning')).toBe(true);
    await consent.click('#allow');
    expect(await consent.textContent('#done-text')).toBeTruthy();
    await signIn.bringToFront();

    const returned = await callback;
    expect(returned.searchParams.get('state')).toBe('e2e-state');
    expect(returned.searchParams.get('iss')).toBe(relayUrl);
    expect(await auth(provider, { serverUrl: `${relayUrl}/mcp`, authorizationCode: returned.searchParams.get('code')! })).toBe('AUTHORIZED');
    await signIn.close();

    const agent = new Client({ name: 'e2e-oauth', version: '1.0.0' });
    await agent.connect(new StreamableHTTPClientTransport(new URL(`${relayUrl}/mcp`), { authProvider: provider }));
    agents.push(agent);
    const status = await agent.callTool({ name: STATUS_TOOL, arguments: {} });
    expect((JSON.parse((status.content as Array<{ text: string }>)[0]!.text) as BridgeStatus).browsers).toHaveLength(1);

    await setup.bringToFront();
    await setup.waitForSelector('#remote-grants-box:not([hidden]) .grant-sign-out');
    expect(await setup.textContent('#remote-grants')).toContain('E2E OAuth Agent');
    await setup.click('#remote-grants .grant-sign-out');
    await setup.waitForSelector('#remote-grants-box', { state: 'hidden' });
    await expect(agent.callTool({ name: STATUS_TOOL, arguments: {} })).rejects.toThrow();
    expect(relayLog).not.toContain(AGENT_TOKEN);
  });

  it('sends the agent back with access_denied when the owner denies', async () => {
    const { provider, authorizationUrl } = oauthAgent();
    expect(await auth(provider, { serverUrl: `${relayUrl}/mcp` })).toBe('REDIRECT');
    const { signIn, consent, callback } = await openSignIn(authorizationUrl());
    await consent.click('#deny');
    await signIn.bringToFront();
    const returned = await callback;
    expect(returned.searchParams.get('error')).toBe('access_denied');
    expect(returned.searchParams.get('code')).toBeNull();
    await signIn.close();
  });
});
