import { describe, expect, it } from 'vitest';
import type { ConsentDetails } from '../background/consent.ts';
import { consentIdFrom, consentView } from './view.ts';

const details = (overrides: Partial<ConsentDetails> = {}): ConsentDetails => ({
  consentId: 'c'.repeat(22),
  client: { name: 'Claude', verifiedHost: 'claude.ai' },
  redirect: { kind: 'web', host: 'claude.ai' },
  pairingCode: 'K7QF-2MXA',
  relayHost: 'relay.example.com',
  expiresAt: 0,
  ...overrides,
});

describe('consentView', () => {
  it('names a verified web client and where approval leads', () => {
    expect(consentView(details())).toEqual({
      lede: 'Claude wants to use this browser',
      identity: 'Identified by claude.ai',
      redirect: 'Sends you back to claude.ai',
      localWarning: false,
      relay: 'relay.example.com',
      code: 'K7QF-2MXA',
    });
  });

  it('warns about unverified clients that return to an app on this computer', () => {
    const view = consentView(details({ client: { name: 'My Agent' }, redirect: { kind: 'loopback', host: '127.0.0.1:4000' } }));
    expect(view.identity).toBe('Name not verified');
    expect(view.redirect).toBe('Sends you back to an app on this computer');
    expect(view.localWarning).toBe(true);
    expect(consentView(details({ redirect: { kind: 'app', host: 'cursor' } })).localWarning).toBe(true);
  });
});

describe('consentIdFrom', () => {
  it('reads the id from the page address', () => {
    expect(consentIdFrom('?id=abc')).toBe('abc');
    expect(consentIdFrom('')).toBeNull();
  });
});
