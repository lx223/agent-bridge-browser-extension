import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { z } from 'zod';
import {
  isLocalHost,
  MAX_CLIENT_NAME_LENGTH,
  REMOTE_MCP_PATH,
  type ClientIdentity,
  type ConsentAskParams,
  type RedirectTarget,
  type RemoteGrant,
} from '@agent-browser-bridge/protocol';
import { fetchClientMetadata, metadataUrlProblem, type MetadataFetcher } from './clientMetadata.ts';
import { noticePage, waitingPage, type Page } from './oauthPages.ts';

export const OAUTH_SCOPE = 'browser';
export const PROTECTED_RESOURCE_PATH = '/.well-known/oauth-protected-resource';
export const AUTHORIZATION_SERVER_PATH = '/.well-known/oauth-authorization-server';
export const AUTHORIZE_PATH = '/oauth/authorize';
export const AUTHORIZE_STATUS_PATH = '/oauth/authorize/status';
export const TOKEN_PATH = '/oauth/token';
export const REGISTER_PATH = '/oauth/register';
export const REVOKE_PATH = '/oauth/revoke';
export const OAUTH_FILE = 'oauth.json';

export interface OAuthLimits {
  codeMs: number;
  accessMs: number;
  refreshMs: number;
  pendingMs: number;
  maxPending: number;
  maxPendingPerHour: number;
  maxClients: number;
  maxGrants: number;
}

export const DEFAULT_OAUTH_LIMITS: OAuthLimits = {
  codeMs: 60_000,
  accessMs: 60 * 60_000,
  refreshMs: 30 * 24 * 60 * 60_000,
  pendingMs: 5 * 60_000,
  maxPending: 3,
  maxPendingPerHour: 10,
  maxClients: 100,
  maxGrants: 32,
};

export type ConsentRequest = ConsentAskParams;

export interface Owner {
  reachable(): boolean;
  ask(request: ConsentRequest, signal: AbortSignal): Promise<'allow' | 'deny'>;
}

export interface OAuthOptions {
  publicHost: string;
  owner: Owner;
  dataDir?: string;
  fetchMetadata?: MetadataFetcher;
  failed?: (req: IncomingMessage, what: string) => Promise<boolean>;
  onGrantsChanged?: () => void;
  log?: (msg: string) => void;
  now?: () => number;
  limits?: Partial<OAuthLimits>;
}

interface Client {
  id: string;
  identity: ClientIdentity;
  redirectUris: string[];
}

const tokenRecord = z.object({ hash: z.string(), expiresAt: z.number() });

const identitySchema = z.object({ name: z.string(), verifiedHost: z.string().optional() });

const registeredClient = z.object({
  id: z.string(),
  name: z.string(),
  redirectUris: z.array(z.string()),
  createdAt: z.number(),
  usedAt: z.number().optional(),
});

const grantSchema = z.object({
  id: z.string(),
  clientId: z.string(),
  client: identitySchema,
  redirect: z.object({ kind: z.enum(['web', 'loopback', 'app']), host: z.string() }),
  scope: z.string(),
  resource: z.string(),
  createdAt: z.number(),
  lastUsedAt: z.number(),
  access: z.array(tokenRecord),
  refresh: tokenRecord,
  retired: z.array(z.string()),
});

const storedState = z.object({ version: z.literal(1), clients: z.array(registeredClient), grants: z.array(grantSchema) });

type RegisteredClient = z.infer<typeof registeredClient>;
type Grant = z.infer<typeof grantSchema>;
type TokenRecord = z.infer<typeof tokenRecord>;

interface Pending {
  id: string;
  consentId: string;
  pairingCode: string;
  client: Client;
  redirectUri: string;
  redirectGiven: boolean;
  state?: string;
  codeChallenge: string;
  scope: string;
  deadline: number;
  removeAt: number;
  redirect?: string;
  abort: AbortController;
}

interface Code {
  clientId: string;
  client: ClientIdentity;
  redirectUri: string;
  redirectGiven: boolean;
  codeChallenge: string;
  scope: string;
  expiresAt: number;
  grantId?: string;
}

class OAuthError extends Error {
  constructor(
    readonly error: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const MAX_FORM_BYTES = 64 * 1024;
const MAX_REDIRECT_URIS = 10;
const MAX_RETIRED_REFRESH = 20;
const MAX_ACCESS_PER_GRANT = 2;
const MAX_CACHED_CLIENTS = 100;
const SAVE_USE_EVERY_MS = 60_000;
const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const UNNAMED_CLIENT = 'Unnamed app';
const BLOCKED_SCHEMES = new Set([
  'about',
  'blob',
  'brave',
  'chrome',
  'chrome-extension',
  'chrome-untrusted',
  'data',
  'edge',
  'file',
  'filesystem',
  'ftp',
  'intent',
  'javascript',
  'mailto',
  'moz-extension',
  'safari-web-extension',
  'sms',
  'tel',
  'vbscript',
  'view-source',
  'ws',
  'wss',
]);
const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, mcp-protocol-version',
  'access-control-max-age': '600',
};

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const newSecret = (prefix: string) => `${prefix}${randomBytes(32).toString('base64url')}`;

const s256 = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

export const newPairingCode = () => {
  const chars = Array.from(randomBytes(8), (byte) => PAIRING_ALPHABET[byte & 31]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
};

export function redirectUriProblem(uri: string): string | undefined {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return 'is not a valid URL';
  }
  if (url.hash || uri.includes('#')) return 'must not contain a fragment';
  if (url.username || url.password) return 'must not contain a user name or password';
  const scheme = url.protocol.slice(0, -1);
  if (scheme === 'https') return url.hostname ? undefined : 'must have a host';
  if (scheme === 'http') return isLocalHost(url.hostname) ? undefined : 'must use https unless it goes to a loopback address';
  if (BLOCKED_SCHEMES.has(scheme)) return `must not use ${scheme}:`;
  return undefined;
}

export function redirectTarget(uri: string): RedirectTarget {
  const url = new URL(uri);
  if (url.protocol === 'https:') return { kind: 'web', host: url.host };
  if (url.protocol === 'http:') return { kind: 'loopback', host: url.host };
  return { kind: 'app', host: url.protocol.slice(0, -1) };
}

const isLoopbackUri = (uri: string) => {
  try {
    const url = new URL(uri);
    return url.protocol === 'http:' && isLocalHost(url.hostname);
  } catch {
    return false;
  }
};

const withoutPort = (uri: string) => {
  const url = new URL(uri);
  url.port = '';
  return url.toString();
};

const withParams = (uri: string, params: Record<string, string | undefined>) => {
  const url = new URL(uri);
  for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, value);
  return url.toString();
};

const duplicateParam = (params: URLSearchParams) => {
  const seen = new Set<string>();
  for (const key of params.keys()) {
    if (seen.has(key)) return key;
    seen.add(key);
  }
  return undefined;
};

const parseScope = (value: string | null) => {
  if (value === null || value.trim() === '') return OAUTH_SCOPE;
  const scopes = value.trim().split(/\s+/);
  return scopes.every((scope) => scope === OAUTH_SCOPE) ? OAUTH_SCOPE : undefined;
};

const cleanName = (value: unknown) => {
  const name = typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim() : '';
  return (name || UNNAMED_CLIENT).slice(0, MAX_CLIENT_NAME_LENGTH);
};

function readText(req: IncomingMessage, limit = MAX_FORM_BYTES): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new OAuthError('invalid_request', 'The request body is too large', 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readForm(req: IncomingMessage) {
  if (!/^application\/x-www-form-urlencoded\b/i.test(req.headers['content-type'] ?? '')) {
    throw new OAuthError('invalid_request', 'Send the request as application/x-www-form-urlencoded');
  }
  const form = new URLSearchParams(await readText(req));
  const duplicate = duplicateParam(form);
  if (duplicate) throw new OAuthError('invalid_request', `${duplicate} is given more than once`);
  return form;
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new OAuthError('invalid_client_metadata', 'Send the registration as application/json');
  try {
    const body: unknown = JSON.parse(await readText(req));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch (err) {
    if (err instanceof OAuthError) throw err;
  }
  throw new OAuthError('invalid_client_metadata', 'The registration must be a JSON object');
}

const basicClientId = (req: IncomingMessage) => {
  const match = /^Basic[ \t]+(\S+)$/i.exec(req.headers.authorization ?? '');
  if (!match) return undefined;
  const decoded = Buffer.from(match[1]!, 'base64').toString('utf8');
  const user = decoded.split(':', 1)[0];
  return user ? decodeURIComponent(user) : undefined;
};

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json', pragma: 'no-cache', ...headers }).end(JSON.stringify(body));
}

function sendPage(res: ServerResponse, page: Page) {
  res.writeHead(page.status, page.headers).end(page.html);
}

function sendRedirect(res: ServerResponse, location: string) {
  res.writeHead(302, { location, 'content-length': '0' }).end();
}

const metadataDocument = z
  .object({
    client_id: z.string(),
    client_name: z.string().optional(),
    redirect_uris: z.array(z.string()).min(1).max(MAX_REDIRECT_URIS),
    token_endpoint_auth_method: z.string().optional(),
  })
  .passthrough();

export class OAuthServer {
  readonly issuer: string;
  readonly resource: string;
  readonly resourceMetadataUrl: string;
  private readonly limits: OAuthLimits;
  private readonly now: () => number;
  private readonly log: (msg: string) => void;
  private readonly fetchMetadata: MetadataFetcher;
  private readonly file?: string;
  private readonly clients = new Map<string, RegisteredClient>();
  private readonly cachedClients = new Map<string, { client: Client; until: number }>();
  private readonly grants = new Map<string, Grant>();
  private readonly byAccess = new Map<string, string>();
  private readonly byRefresh = new Map<string, string>();
  private readonly byRetired = new Map<string, string>();
  private readonly codes = new Map<string, Code>();
  private readonly pending = new Map<string, Pending>();
  private recentSignIns: number[] = [];
  private savedAt = 0;
  private unsavedUse = false;

  constructor(private readonly opts: OAuthOptions) {
    const hostname = new URL(`http://${opts.publicHost}`).hostname;
    this.issuer = `${isLocalHost(hostname) ? 'http' : 'https'}://${opts.publicHost}`;
    this.resource = `${this.issuer}${REMOTE_MCP_PATH}`;
    this.resourceMetadataUrl = `${this.issuer}${PROTECTED_RESOURCE_PATH}${REMOTE_MCP_PATH}`;
    this.limits = { ...DEFAULT_OAUTH_LIMITS, ...opts.limits };
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? (() => {});
    this.fetchMetadata = opts.fetchMetadata ?? fetchClientMetadata;
    if (opts.dataDir) {
      this.file = join(opts.dataDir, OAUTH_FILE);
      this.load(opts.dataDir);
    }
  }

  handles(path: string) {
    return (
      path === PROTECTED_RESOURCE_PATH ||
      path === `${PROTECTED_RESOURCE_PATH}${REMOTE_MCP_PATH}` ||
      path === AUTHORIZATION_SERVER_PATH ||
      path === AUTHORIZE_PATH ||
      path === AUTHORIZE_STATUS_PATH ||
      path === TOKEN_PATH ||
      path === REGISTER_PATH ||
      path === REVOKE_PATH
    );
  }

  challenge(invalidToken: boolean) {
    const error = invalidToken ? ', error="invalid_token"' : '';
    return `Bearer realm="agent-browser-bridge", resource_metadata="${this.resourceMetadataUrl}", scope="${OAUTH_SCOPE}"${error}`;
  }

  async handle(req: IncomingMessage, res: ServerResponse, path: string) {
    const url = new URL(req.url ?? '/', this.issuer);
    const page = path === AUTHORIZE_PATH || path === AUTHORIZE_STATUS_PATH;
    if (!page) for (const [name, value] of Object.entries(CORS_HEADERS)) res.setHeader(name, value);
    if (req.method === 'OPTIONS' && !page) {
      res.writeHead(204).end();
      return;
    }
    try {
      if (path === AUTHORIZATION_SERVER_PATH) return this.only(req, 'GET', () => sendJson(res, 200, this.serverMetadata()));
      if (path.startsWith(PROTECTED_RESOURCE_PATH)) return this.only(req, 'GET', () => sendJson(res, 200, this.resourceMetadata()));
      if (path === AUTHORIZE_PATH) return await this.only(req, 'GET', () => this.authorize(req, res, url));
      if (path === AUTHORIZE_STATUS_PATH) return this.only(req, 'GET', () => this.authorizeStatus(res, url));
      if (path === TOKEN_PATH) return await this.only(req, 'POST', () => this.token(req, res));
      if (path === REGISTER_PATH) return await this.only(req, 'POST', () => this.register(req, res));
      if (path === REVOKE_PATH) return await this.only(req, 'POST', () => this.revokeRequest(req, res));
    } catch (err) {
      if (!(err instanceof OAuthError)) throw err;
      if (res.headersSent || res.destroyed) return;
      if (page) sendPage(res, noticePage(err.status, 'Sign-in failed', err.message));
      else sendJson(res, err.status, { error: err.error, error_description: err.message });
    }
  }

  verify(token: string): boolean {
    const hash = hashToken(token);
    const grant = this.grants.get(this.byAccess.get(hash) ?? '');
    const now = this.now();
    if (!grant || grant.resource !== this.resource) return false;
    const record = grant.access.find((entry) => entry.hash === hash);
    if (!record || record.expiresAt <= now) return false;
    grant.lastUsedAt = now;
    this.unsavedUse = true;
    if (now - this.savedAt >= SAVE_USE_EVERY_MS) {
      this.save();
      this.opts.onGrantsChanged?.();
    }
    return true;
  }

  grantList(): RemoteGrant[] {
    return [...this.grants.values()]
      .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
      .map((grant) => ({ id: grant.id, client: grant.client, redirect: grant.redirect, createdAt: grant.createdAt, lastUsedAt: grant.lastUsedAt }));
  }

  revoke(grantId: string, reason = 'signed out by the owner') {
    const grant = this.grants.get(grantId);
    if (!grant) return false;
    for (const record of grant.access) this.byAccess.delete(record.hash);
    this.byRefresh.delete(grant.refresh.hash);
    for (const hash of grant.retired) this.byRetired.delete(hash);
    this.grants.delete(grantId);
    this.log(`Signed out ${grant.client.name} (${reason})`);
    this.changed();
    return true;
  }

  sweep() {
    const now = this.now();
    for (const [hash, code] of this.codes) if (code.expiresAt <= now) this.codes.delete(hash);
    for (const [id, pending] of this.pending) {
      if (!pending.redirect && pending.deadline <= now) this.decide(pending, 'deny', 'The sign-in was not approved in time');
      if (pending.removeAt <= now) this.pending.delete(id);
    }
    for (const [id, cached] of this.cachedClients) if (cached.until <= now) this.cachedClients.delete(id);
    let dropped = false;
    for (const grant of [...this.grants.values()]) {
      if (grant.refresh.expiresAt > now) continue;
      this.revoke(grant.id, 'not used for too long');
      dropped = true;
    }
    if (!dropped && this.unsavedUse) this.save();
  }

  stop() {
    for (const pending of this.pending.values()) pending.abort.abort();
    if (this.unsavedUse) this.save();
  }

  private only(req: IncomingMessage, method: string, run: () => unknown) {
    if (req.method !== method) throw new OAuthError('invalid_request', `Use ${method}`, 405);
    return run();
  }

  private serverMetadata() {
    return {
      issuer: this.issuer,
      authorization_endpoint: `${this.issuer}${AUTHORIZE_PATH}`,
      token_endpoint: `${this.issuer}${TOKEN_PATH}`,
      registration_endpoint: `${this.issuer}${REGISTER_PATH}`,
      revocation_endpoint: `${this.issuer}${REVOKE_PATH}`,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [OAUTH_SCOPE],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    };
  }

  private resourceMetadata() {
    return {
      resource: this.resource,
      authorization_servers: [this.issuer],
      scopes_supported: [OAUTH_SCOPE],
      bearer_methods_supported: ['header'],
      resource_name: 'Agent Browser Bridge relay',
    };
  }

  private async failed(req: IncomingMessage, res: ServerResponse, what: string) {
    if (!this.opts.failed) return;
    if (await this.opts.failed(req, what)) return;
    res.destroy();
    throw new OAuthError('slow_down', 'Too many failed attempts', 429);
  }

  private async authorize(req: IncomingMessage, res: ServerResponse, url: URL) {
    const query = url.searchParams;
    const duplicate = duplicateParam(query);
    if (duplicate) throw new OAuthError('invalid_request', `The sign-in request gives ${duplicate} more than once.`);
    const clientId = query.get('client_id');
    if (!clientId) throw new OAuthError('invalid_request', 'The sign-in request has no client_id.');
    let client: Client | undefined;
    try {
      client = await this.resolveClient(clientId);
    } catch (err) {
      await this.failed(req, res, 'a sign-in for an unknown app');
      throw new OAuthError('invalid_client', `The app could not be identified: ${err instanceof Error ? err.message : String(err)}.`);
    }
    if (!client) {
      await this.failed(req, res, 'a sign-in for an unknown app');
      throw new OAuthError('invalid_client', 'This app is not registered with the relay. Remove the relay from the app and add it again.');
    }
    const requested = query.get('redirect_uri') ?? undefined;
    const redirectUri = this.matchRedirect(client, requested);
    if (!redirectUri) {
      await this.failed(req, res, 'a sign-in with an unregistered redirect');
      throw new OAuthError('invalid_request', 'The app asked to return to an address it did not register.');
    }
    const state = query.get('state') ?? undefined;
    const back = (error: string, description: string) =>
      sendRedirect(res, withParams(redirectUri, { error, error_description: description, state, iss: this.issuer }));
    if (query.get('response_type') !== 'code') return back('unsupported_response_type', 'Only response_type=code is supported');
    const codeChallenge = query.get('code_challenge');
    if (!codeChallenge || !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)) return back('invalid_request', 'A PKCE code_challenge is required');
    if (query.get('code_challenge_method') !== 'S256') return back('invalid_request', 'code_challenge_method must be S256');
    const scope = parseScope(query.get('scope'));
    if (!scope) return back('invalid_scope', `The only scope is ${OAUTH_SCOPE}`);
    const resource = query.get('resource');
    if (resource !== null && !this.isResource(resource)) return back('invalid_target', `The resource must be ${this.resource}`);
    if (!this.opts.owner.reachable()) {
      sendPage(
        res,
        noticePage(503, 'Connect your browser first', 'No browser is connected to this relay, so there is nobody to approve the sign-in. Open the browser where Agent Browser Bridge is connected to this relay, then try again.', `${url.pathname}${url.search}`),
      );
      return;
    }
    const now = this.now();
    this.recentSignIns = this.recentSignIns.filter((at) => now - at < 60 * 60_000);
    const waiting = [...this.pending.values()].filter((entry) => !entry.redirect).length;
    if (waiting >= this.limits.maxPending || this.recentSignIns.length >= this.limits.maxPendingPerHour) {
      sendPage(res, noticePage(429, 'Too many sign-ins', 'Too many sign-ins were started on this relay recently. Wait a few minutes and try again.'));
      return;
    }
    this.recentSignIns.push(now);
    const pending: Pending = {
      id: randomBytes(32).toString('base64url'),
      consentId: randomBytes(24).toString('base64url'),
      pairingCode: newPairingCode(),
      client,
      redirectUri,
      redirectGiven: requested !== undefined,
      ...(state !== undefined && { state }),
      codeChallenge,
      scope,
      deadline: now + this.limits.pendingMs,
      removeAt: now + this.limits.pendingMs + this.limits.codeMs,
      abort: new AbortController(),
    };
    this.pending.set(pending.id, pending);
    this.askOwner(pending);
    sendRedirect(res, `${AUTHORIZE_STATUS_PATH}?request=${pending.id}`);
  }

  private askOwner(pending: Pending) {
    const request: ConsentRequest = {
      consentId: pending.consentId,
      client: pending.client.identity,
      redirect: redirectTarget(pending.redirectUri),
      pairingCode: pending.pairingCode,
      relayHost: this.opts.publicHost,
      timeoutMs: Math.max(1, pending.deadline - this.now()),
    };
    this.log(`Asking the browser to approve a sign-in for ${pending.client.identity.name}`);
    this.opts.owner.ask(request, pending.abort.signal).then(
      (answer) => this.decide(pending, answer, 'The owner did not approve the sign-in'),
      () => this.decide(pending, 'deny', 'The browser could not ask the owner'),
    );
  }

  private decide(pending: Pending, answer: 'allow' | 'deny', reason: string) {
    if (pending.redirect || this.pending.get(pending.id) !== pending) return;
    const now = this.now();
    if (answer === 'allow' && now < pending.deadline) {
      const code = newSecret('abb_code_');
      this.codes.set(hashToken(code), {
        clientId: pending.client.id,
        client: pending.client.identity,
        redirectUri: pending.redirectUri,
        redirectGiven: pending.redirectGiven,
        codeChallenge: pending.codeChallenge,
        scope: pending.scope,
        expiresAt: now + this.limits.codeMs,
      });
      pending.redirect = withParams(pending.redirectUri, { code, state: pending.state, iss: this.issuer });
      this.log(`The owner approved a sign-in for ${pending.client.identity.name}`);
    } else {
      pending.redirect = withParams(pending.redirectUri, { error: 'access_denied', error_description: reason, state: pending.state, iss: this.issuer });
      this.log(`A sign-in for ${pending.client.identity.name} was not approved`);
    }
    pending.abort.abort();
    pending.removeAt = now + this.limits.codeMs;
  }

  private authorizeStatus(res: ServerResponse, url: URL) {
    const pending = this.pending.get(url.searchParams.get('request') ?? '');
    if (!pending) {
      sendPage(res, noticePage(410, 'This sign-in has ended', 'This sign-in is no longer waiting. Start it again from the app.'));
      return;
    }
    if (!pending.redirect && pending.deadline <= this.now()) this.decide(pending, 'deny', 'The sign-in was not approved in time');
    if (pending.redirect) {
      this.pending.delete(pending.id);
      sendRedirect(res, pending.redirect);
      return;
    }
    sendPage(res, waitingPage({ clientName: pending.client.identity.name, pairingCode: pending.pairingCode, relayHost: this.opts.publicHost }));
  }

  private async token(req: IncomingMessage, res: ServerResponse) {
    const form = await readForm(req);
    const clientId = form.get('client_id') ?? basicClientId(req);
    if (!clientId) throw new OAuthError('invalid_request', 'client_id is required');
    const grantType = form.get('grant_type');
    const resource = form.get('resource');
    if (resource !== null && !this.isResource(resource)) throw new OAuthError('invalid_target', `The resource must be ${this.resource}`);
    let grant: Grant;
    if (grantType === 'authorization_code') grant = await this.exchangeCode(req, res, form, clientId);
    else if (grantType === 'refresh_token') grant = await this.refresh(req, res, form, clientId);
    else throw new OAuthError('unsupported_grant_type', 'Use authorization_code or refresh_token');
    sendJson(res, 200, this.issue(grant));
  }

  private async exchangeCode(req: IncomingMessage, res: ServerResponse, form: URLSearchParams, clientId: string): Promise<Grant> {
    const code = form.get('code');
    const verifier = form.get('code_verifier');
    const hash = code ? hashToken(code) : '';
    const record = this.codes.get(hash);
    const invalid = async (what: string) => {
      await this.failed(req, res, 'a token request');
      return new OAuthError('invalid_grant', what);
    };
    if (!record || record.expiresAt <= this.now()) throw await invalid('The authorization code is not valid');
    if (record.grantId) {
      this.revoke(record.grantId, 'its authorization code was used twice');
      throw await invalid('The authorization code was already used');
    }
    if (record.clientId !== clientId) throw await invalid('The authorization code was issued to another client');
    const redirectUri = form.get('redirect_uri');
    if (redirectUri !== null ? redirectUri !== record.redirectUri : record.redirectGiven) throw await invalid('redirect_uri does not match the sign-in request');
    if (!verifier || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || s256(verifier) !== record.codeChallenge) throw await invalid('The PKCE code_verifier does not match');
    const grant = this.createGrant(record);
    record.grantId = grant.id;
    return grant;
  }

  private async refresh(req: IncomingMessage, res: ServerResponse, form: URLSearchParams, clientId: string): Promise<Grant> {
    const token = form.get('refresh_token');
    const hash = token ? hashToken(token) : '';
    const invalid = async (what: string) => {
      await this.failed(req, res, 'a token request');
      return new OAuthError('invalid_grant', what);
    };
    const reused = this.byRetired.get(hash);
    if (reused) {
      this.revoke(reused, 'an old refresh token was used again');
      throw await invalid('The refresh token was already used');
    }
    const grant = this.grants.get(this.byRefresh.get(hash) ?? '');
    if (!grant || grant.refresh.expiresAt <= this.now()) throw await invalid('The refresh token is not valid');
    if (grant.clientId !== clientId) throw await invalid('The refresh token was issued to another client');
    const scope = form.get('scope');
    if (scope !== null && parseScope(scope) === undefined) throw new OAuthError('invalid_scope', `The only scope is ${OAUTH_SCOPE}`);
    this.byRefresh.delete(grant.refresh.hash);
    grant.retired = [grant.refresh.hash, ...grant.retired].slice(0, MAX_RETIRED_REFRESH);
    this.byRetired.set(grant.refresh.hash, grant.id);
    for (const [retired, owner] of this.byRetired) if (owner === grant.id && !grant.retired.includes(retired)) this.byRetired.delete(retired);
    return grant;
  }

  private createGrant(code: Code): Grant {
    const now = this.now();
    if (this.grants.size >= this.limits.maxGrants) {
      const oldest = [...this.grants.values()].sort((a, b) => a.lastUsedAt - b.lastUsedAt)[0];
      if (oldest) this.revoke(oldest.id, 'too many signed-in agents');
    }
    const registered = this.clients.get(code.clientId);
    if (registered) registered.usedAt = now;
    const grant: Grant = {
      id: randomBytes(16).toString('base64url'),
      clientId: code.clientId,
      client: code.client,
      redirect: redirectTarget(code.redirectUri),
      scope: code.scope,
      resource: this.resource,
      createdAt: now,
      lastUsedAt: now,
      access: [],
      refresh: { hash: '', expiresAt: 0 },
      retired: [],
    };
    this.grants.set(grant.id, grant);
    this.log(`Signed in ${grant.client.name}`);
    return grant;
  }

  private issue(grant: Grant) {
    const now = this.now();
    const accessToken = newSecret('abb_at_');
    const refreshToken = newSecret('abb_rt_');
    const access: TokenRecord = { hash: hashToken(accessToken), expiresAt: now + this.limits.accessMs };
    const kept = grant.access.filter((record) => record.expiresAt > now).slice(0, MAX_ACCESS_PER_GRANT - 1);
    for (const record of grant.access) if (!kept.includes(record)) this.byAccess.delete(record.hash);
    grant.access = [access, ...kept];
    grant.refresh = { hash: hashToken(refreshToken), expiresAt: now + this.limits.refreshMs };
    grant.lastUsedAt = now;
    this.byAccess.set(access.hash, grant.id);
    this.byRefresh.set(grant.refresh.hash, grant.id);
    this.changed();
    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: Math.round(this.limits.accessMs / 1000),
      refresh_token: refreshToken,
      scope: grant.scope,
    };
  }

  private async register(req: IncomingMessage, res: ServerResponse) {
    const body = await readJson(req);
    const uris = body.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || uris.length > MAX_REDIRECT_URIS || !uris.every((uri) => typeof uri === 'string')) {
      throw new OAuthError('invalid_redirect_uri', `redirect_uris must list 1 to ${MAX_REDIRECT_URIS} addresses`);
    }
    for (const uri of uris as string[]) {
      const problem = redirectUriProblem(uri);
      if (problem) throw new OAuthError('invalid_redirect_uri', `The redirect URI ${problem}`);
    }
    const grantTypes = body.grant_types;
    if (grantTypes !== undefined && !(Array.isArray(grantTypes) && grantTypes.includes('authorization_code'))) {
      throw new OAuthError('invalid_client_metadata', 'grant_types must include authorization_code');
    }
    const responseTypes = body.response_types;
    if (responseTypes !== undefined && !(Array.isArray(responseTypes) && responseTypes.includes('code'))) {
      throw new OAuthError('invalid_client_metadata', 'response_types must include code');
    }
    this.makeRoomForClient();
    const now = this.now();
    const client: RegisteredClient = { id: `abb_client_${randomBytes(16).toString('base64url')}`, name: cleanName(body.client_name), redirectUris: uris as string[], createdAt: now };
    this.clients.set(client.id, client);
    this.save();
    this.log(`Registered ${client.name}`);
    sendJson(res, 201, {
      client_id: client.id,
      client_id_issued_at: Math.floor(now / 1000),
      client_name: client.name,
      redirect_uris: client.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: OAUTH_SCOPE,
    });
  }

  private makeRoomForClient() {
    if (this.clients.size < this.limits.maxClients) return;
    const byAge = [...this.clients.values()].sort((a, b) => (a.usedAt ?? a.createdAt - 1e15) - (b.usedAt ?? b.createdAt - 1e15));
    const evict = byAge[0];
    if (evict) this.clients.delete(evict.id);
  }

  private async revokeRequest(req: IncomingMessage, res: ServerResponse) {
    const form = await readForm(req);
    const token = form.get('token');
    if (!token) throw new OAuthError('invalid_request', 'token is required');
    const clientId = form.get('client_id') ?? basicClientId(req);
    const hash = hashToken(token);
    const grant = this.grants.get(this.byAccess.get(hash) ?? this.byRefresh.get(hash) ?? '');
    if (grant && (clientId === undefined || grant.clientId === clientId)) this.revoke(grant.id, 'signed out by the app');
    res.writeHead(200, { 'content-length': '0' }).end();
  }

  private isResource(value: string) {
    return value.replace(/\/+$/, '') === this.resource;
  }

  private matchRedirect(client: Client, requested: string | undefined) {
    if (requested === undefined) return client.redirectUris.length === 1 ? client.redirectUris[0] : undefined;
    if (client.redirectUris.includes(requested)) return requested;
    if (!isLoopbackUri(requested)) return undefined;
    const portless = withoutPort(requested);
    return client.redirectUris.some((uri) => isLoopbackUri(uri) && withoutPort(uri) === portless) ? requested : undefined;
  }

  private async resolveClient(clientId: string): Promise<Client | undefined> {
    const registered = this.clients.get(clientId);
    if (registered) return { id: registered.id, identity: { name: registered.name }, redirectUris: registered.redirectUris };
    if (!clientId.startsWith('https://')) return undefined;
    const cached = this.cachedClients.get(clientId);
    if (cached && cached.until > this.now()) return cached.client;
    const url = new URL(clientId);
    const problem = metadataUrlProblem(url);
    if (problem) throw new Error(`its client id ${problem}`);
    const fetched = await this.fetchMetadata(url);
    const parsed = metadataDocument.safeParse(fetched.body);
    if (!parsed.success) throw new Error('its client metadata document is missing client_id or redirect_uris');
    if (parsed.data.client_id !== clientId) throw new Error('its client metadata document names a different client_id');
    const method = parsed.data.token_endpoint_auth_method;
    if (method !== undefined && method !== 'none') throw new Error(`it signs in with ${method}, which the relay does not support`);
    for (const uri of parsed.data.redirect_uris) {
      const uriProblem = redirectUriProblem(uri);
      if (uriProblem) throw new Error(`its redirect URI ${uriProblem}`);
    }
    const client: Client = { id: clientId, identity: { name: cleanName(parsed.data.client_name), verifiedHost: url.hostname }, redirectUris: parsed.data.redirect_uris };
    if (fetched.maxAgeMs > 0) {
      if (this.cachedClients.size >= MAX_CACHED_CLIENTS) this.cachedClients.delete(this.cachedClients.keys().next().value!);
      this.cachedClients.set(clientId, { client, until: this.now() + fetched.maxAgeMs });
    }
    return client;
  }

  private changed() {
    this.save();
    this.opts.onGrantsChanged?.();
  }

  private load(dataDir: string) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    let text: string;
    try {
      text = readFileSync(this.file!, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
    let state: z.infer<typeof storedState>;
    try {
      state = storedState.parse(JSON.parse(text));
    } catch {
      throw new Error(`${this.file} is not a valid OAuth state file. Move it away to start with no signed-in agents.`);
    }
    const now = this.now();
    for (const client of state.clients) this.clients.set(client.id, client);
    for (const grant of state.grants) {
      if (grant.refresh.expiresAt <= now || grant.resource !== this.resource) continue;
      this.grants.set(grant.id, grant);
      for (const record of grant.access) this.byAccess.set(record.hash, grant.id);
      this.byRefresh.set(grant.refresh.hash, grant.id);
      for (const hash of grant.retired) this.byRetired.set(hash, grant.id);
    }
    this.savedAt = now;
  }

  private save() {
    this.savedAt = this.now();
    this.unsavedUse = false;
    if (!this.file) return;
    const state: z.infer<typeof storedState> = { version: 1, clients: [...this.clients.values()], grants: [...this.grants.values()] };
    const temporary = `${this.file}.${process.pid}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(state), { mode: 0o600 });
      renameSync(temporary, this.file);
    } catch (err) {
      this.log(`Could not save signed-in agents to ${this.file}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
