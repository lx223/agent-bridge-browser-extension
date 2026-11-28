import {
  CONSENT_ASK_METHOD,
  CONSENT_CANCEL_METHOD,
  consentAskParams,
  consentCancelParams,
  type ClientIdentity,
  type ConsentAnswer,
  type ConsentAskParams,
  type ConsentCancelled,
  type ConsentCancelParams,
  type ConsentMethod,
  type ConsentResult,
  type RedirectTarget,
} from '@agent-browser-bridge/protocol';

export const CONSENT_PAGE = 'src/consent/index.html';
export const MAX_PENDING_CONSENTS = 3;

export interface ConsentDetails {
  consentId: string;
  client: ClientIdentity;
  redirect: RedirectTarget;
  pairingCode: string;
  relayHost: string;
  expiresAt: number;
}

export interface ConsentTabs {
  create(props: { url: string; active: boolean }): Promise<{ id?: number; windowId: number }>;
  remove(tabId: number): Promise<void>;
}

export interface ConsentManagerOptions {
  tabs: ConsentTabs;
  pageUrl: (consentId: string) => string;
  focusWindow?: (windowId: number) => Promise<unknown>;
  now?: () => number;
}

interface Pending {
  details: ConsentDetails;
  tabId?: number;
  timer: ReturnType<typeof setTimeout>;
  resolve: (result: ConsentResult) => void;
}

function parse<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false; error: { message: string } } }, method: string, params: unknown): T {
  const parsed = schema.safeParse(params ?? {});
  if (!parsed.success) throw new Error(`Invalid params for ${method}: ${parsed.error.message}`);
  return parsed.data;
}

export const consentPageUrl = (base: string, consentId: string) => `${base}?id=${encodeURIComponent(consentId)}`;

export class ConsentManager {
  private readonly pending = new Map<string, Pending>();
  private readonly now: () => number;

  constructor(private readonly options: ConsentManagerOptions) {
    this.now = options.now ?? Date.now;
  }

  async dispatch(method: ConsentMethod, params: unknown): Promise<ConsentResult | ConsentCancelled> {
    switch (method) {
      case CONSENT_ASK_METHOD:
        return this.ask(parse(consentAskParams, method, params));
      case CONSENT_CANCEL_METHOD:
        return this.cancel(parse(consentCancelParams, method, params));
    }
  }

  async ask(params: ConsentAskParams): Promise<ConsentResult> {
    const { consentId, timeoutMs, ...rest } = params;
    if (this.pending.has(consentId)) throw new Error(`Sign-in request ${consentId} is already waiting.`);
    if (this.pending.size >= MAX_PENDING_CONSENTS) throw new Error('Too many sign-in requests are waiting for an answer in this browser.');
    const details: ConsentDetails = { consentId, ...rest, expiresAt: this.now() + timeoutMs };
    const result = new Promise<ConsentResult>((resolve) => {
      const timer = setTimeout(() => this.finish(consentId, 'expired', true), timeoutMs);
      this.pending.set(consentId, { details, timer, resolve });
    });
    try {
      const tab = await this.options.tabs.create({ url: this.options.pageUrl(consentId), active: true });
      const entry = this.pending.get(consentId);
      if (entry && tab.id !== undefined) entry.tabId = tab.id;
      else if (tab.id !== undefined) await this.options.tabs.remove(tab.id).catch(() => undefined);
      await this.options.focusWindow?.(tab.windowId).catch(() => undefined);
    } catch (error) {
      const entry = this.pending.get(consentId);
      if (entry) {
        clearTimeout(entry.timer);
        this.pending.delete(consentId);
      }
      throw error;
    }
    return result;
  }

  async cancel({ consentId }: ConsentCancelParams): Promise<ConsentCancelled> {
    return { removed: this.finish(consentId, 'cancelled', true) };
  }

  details(consentId: string): ConsentDetails | null {
    return this.pending.get(consentId)?.details ?? null;
  }

  answer(consentId: string, allow: boolean): boolean {
    return this.finish(consentId, allow ? 'allow' : 'deny', false);
  }

  tabClosed(tabId: number) {
    for (const [consentId, entry] of this.pending) {
      if (entry.tabId === tabId) this.finish(consentId, 'closed', false);
    }
  }

  private finish(consentId: string, answer: ConsentAnswer, closeTab: boolean): boolean {
    const entry = this.pending.get(consentId);
    if (!entry) return false;
    clearTimeout(entry.timer);
    this.pending.delete(consentId);
    if (closeTab && entry.tabId !== undefined) void this.options.tabs.remove(entry.tabId).catch(() => undefined);
    entry.resolve({ answer });
    return true;
  }
}
