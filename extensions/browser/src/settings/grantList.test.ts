import { describe, expect, it } from 'vitest';
import type { RemoteGrant } from '@agent-browser-bridge/protocol';
import { grantViews } from './grantList.ts';

const NOW = 10 * 24 * 60 * 60_000;
const minutes = (n: number) => NOW - n * 60_000;

const grant = (id: string, overrides: Partial<RemoteGrant> = {}): RemoteGrant => ({
  id,
  client: { name: 'Claude', verifiedHost: 'claude.ai' },
  redirect: { kind: 'web', host: 'claude.ai' },
  createdAt: minutes(180),
  lastUsedAt: minutes(5),
  ...overrides,
});

describe('grantViews', () => {
  it('describes each signed-in agent, most recently used first', () => {
    const views = grantViews(
      [
        grant('old', { lastUsedAt: minutes(120) }),
        grant('cursor', { client: { name: 'Cursor' }, redirect: { kind: 'app', host: 'cursor' }, createdAt: minutes(1), lastUsedAt: minutes(0) }),
        grant('claude'),
      ],
      NOW,
    );
    expect(views.map((view) => view.id)).toEqual(['cursor', 'claude', 'old']);
    expect(views[0]).toEqual({
      id: 'cursor',
      name: 'Cursor',
      identity: 'Name not verified',
      verified: false,
      details: ['Signed in from an app on this computer', 'Approved 1 minute ago', 'Last used just now'],
    });
    expect(views[1]).toEqual({
      id: 'claude',
      name: 'Claude',
      identity: 'Identified by claude.ai',
      verified: true,
      details: ['Signed in through claude.ai', 'Approved 3 hours ago', 'Last used 5 minutes ago'],
    });
  });

  it('treats loopback redirects as an app on this computer', () => {
    const [view] = grantViews([grant('local', { redirect: { kind: 'loopback', host: '127.0.0.1:33418' } })], NOW);
    expect(view!.details[0]).toBe('Signed in from an app on this computer');
  });
});
