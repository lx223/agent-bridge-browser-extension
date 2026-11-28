import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONSENT_ASK_METHOD, CONSENT_CANCEL_METHOD, type ConsentAskParams } from '@agent-browser-bridge/protocol';
import { ConsentManager, consentPageUrl, MAX_PENDING_CONSENTS, type ConsentTabs } from './consent.ts';

const id = (n: number) => `consent-${String(n).padStart(16, '0')}`;

const params = (n = 1, overrides: Partial<ConsentAskParams> = {}): ConsentAskParams => ({
  consentId: id(n),
  client: { name: 'Claude', verifiedHost: 'claude.ai' },
  redirect: { kind: 'web', host: 'claude.ai' },
  pairingCode: 'K7QF-2MXA',
  relayHost: 'relay.example.com',
  timeoutMs: 60_000,
  ...overrides,
});

function setup() {
  let nextTab = 10;
  const open = new Set<number>();
  const tabs: ConsentTabs = {
    create: vi.fn(async () => {
      const tabId = nextTab++;
      open.add(tabId);
      return { id: tabId, windowId: 3 };
    }),
    remove: vi.fn(async (tabId: number) => void open.delete(tabId)),
  };
  const focusWindow = vi.fn(async () => undefined);
  const manager = new ConsentManager({ tabs, focusWindow, pageUrl: (consentId) => consentPageUrl('chrome-extension://abc/src/consent/index.html', consentId), now: () => 1_000 });
  return { manager, tabs, focusWindow, open };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.useRealTimers();
});

describe('ConsentManager', () => {
  it('opens the consent page in a focused tab and answers allow', async () => {
    const { manager, tabs, focusWindow } = setup();
    const answer = manager.dispatch(CONSENT_ASK_METHOD, params());
    await settle();
    expect(tabs.create).toHaveBeenCalledWith({ url: `chrome-extension://abc/src/consent/index.html?id=${id(1)}`, active: true });
    expect(focusWindow).toHaveBeenCalledWith(3);
    expect(manager.details(id(1))).toEqual({
      consentId: id(1),
      client: { name: 'Claude', verifiedHost: 'claude.ai' },
      redirect: { kind: 'web', host: 'claude.ai' },
      pairingCode: 'K7QF-2MXA',
      relayHost: 'relay.example.com',
      expiresAt: 61_000,
    });
    expect(manager.answer(id(1), true)).toBe(true);
    expect(await answer).toEqual({ answer: 'allow' });
    expect(manager.details(id(1))).toBeNull();
    expect(manager.answer(id(1), false)).toBe(false);
    expect(tabs.remove).not.toHaveBeenCalled();
  });

  it('answers deny', async () => {
    const { manager } = setup();
    const answer = manager.ask(params());
    await settle();
    manager.answer(id(1), false);
    expect(await answer).toEqual({ answer: 'deny' });
  });

  it('answers closed when the owner closes the consent tab', async () => {
    const { manager } = setup();
    const answer = manager.ask(params());
    await settle();
    manager.tabClosed(99);
    manager.tabClosed(10);
    expect(await answer).toEqual({ answer: 'closed' });
  });

  it('expires after the timeout and closes the tab', async () => {
    vi.useFakeTimers();
    const { manager, open } = setup();
    const answer = manager.ask(params(1, { timeoutMs: 5_000 }));
    await vi.advanceTimersByTimeAsync(4_999);
    expect(manager.details(id(1))).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(await answer).toEqual({ answer: 'expired' });
    expect(open.size).toBe(0);
  });

  it('cancels a waiting request and closes its tab', async () => {
    const { manager, open } = setup();
    const answer = manager.ask(params());
    await settle();
    expect(await manager.dispatch(CONSENT_CANCEL_METHOD, { consentId: id(1) })).toEqual({ removed: true });
    expect(await answer).toEqual({ answer: 'cancelled' });
    expect(open.size).toBe(0);
    expect(await manager.dispatch(CONSENT_CANCEL_METHOD, { consentId: id(1) })).toEqual({ removed: false });
  });

  it('closes the tab when the request is cancelled before the tab finished opening', async () => {
    const { manager, open } = setup();
    const answer = manager.ask(params());
    await manager.cancel({ consentId: id(1) });
    expect(await answer).toEqual({ answer: 'cancelled' });
    await settle();
    expect(open.size).toBe(0);
  });

  it('refuses a duplicate id and more than the pending limit', async () => {
    const { manager } = setup();
    const waiting = Array.from({ length: MAX_PENDING_CONSENTS }, (_, index) => manager.ask(params(index + 1)));
    await settle();
    await expect(manager.ask(params(1))).rejects.toThrow(/already waiting/);
    await expect(manager.ask(params(MAX_PENDING_CONSENTS + 1))).rejects.toThrow(/Too many/);
    for (let index = 1; index <= MAX_PENDING_CONSENTS; index++) manager.answer(id(index), false);
    expect(await Promise.all(waiting)).toEqual(Array(MAX_PENDING_CONSENTS).fill({ answer: 'deny' }));
  });

  it('rejects invalid params and forgets a request whose tab could not open', async () => {
    const { manager, tabs } = setup();
    await expect(manager.dispatch(CONSENT_ASK_METHOD, { consentId: 'x' })).rejects.toThrow(/Invalid params for consent.ask/);
    vi.mocked(tabs.create).mockRejectedValueOnce(new Error('no window'));
    await expect(manager.ask(params())).rejects.toThrow('no window');
    expect(manager.details(id(1))).toBeNull();
  });
});
