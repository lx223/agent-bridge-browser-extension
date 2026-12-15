import { afterEach, describe, expect, it, vi } from 'vitest';
import { toolDefinitions, type Method, type ParamsOf } from '@agent-browser-bridge/protocol';
import { installFakeChrome } from '../../test/fakeChrome.ts';
import type { Handlers } from '../handlers.ts';
import { firefoxHandlers } from './handlers.ts';

interface FakeTab {
  id: number;
  windowId: number;
  index: number;
  url: string;
  title: string;
  pinned: boolean;
  active: boolean;
  discarded: boolean;
}

interface ClosedSession {
  tab?: { sessionId: string };
  window?: { sessionId: string };
}

const tab = (id: number, extra: Partial<FakeTab> = {}): FakeTab => ({
  id,
  windowId: 1,
  index: id - 1,
  url: `https://example.com/${id}`,
  title: `Tab ${id}`,
  pinned: false,
  active: false,
  discarded: false,
  ...extra,
});

const params = <M extends Method>(method: M, input: unknown) => toolDefinitions[method].params.parse(input) as ParamsOf<M>;

function fakeFirefox({ tabs = [], closed = [] }: { tabs?: FakeTab[]; closed?: ClosedSession[] } = {}) {
  const find = (id: number) => {
    const found = tabs.find((candidate) => candidate.id === id);
    if (!found) throw new Error(`Invalid tab ID: ${id}`);
    return found;
  };
  const hostOf = (pattern: string) => /^[^:]+:\/\/([^/]*)/.exec(pattern)?.[1];
  const api = {
    tabs: {
      get: vi.fn(async (id: number) => ({ ...find(id) })),
      query: vi.fn(async (query: { url?: string; pinned?: boolean }) =>
        tabs
          .filter((candidate) => query.pinned === undefined || candidate.pinned === query.pinned)
          .filter((candidate) => query.url === undefined || (hostOf(query.url) === new URL(candidate.url).hostname && !/:\d/.test(hostOf(query.url) ?? '')))
          .map((candidate) => ({ ...candidate })),
      ),
      discard: vi.fn(async (id: number) => {
        const target = find(id);
        if (!target.active) target.discarded = true;
      }),
    },
    sessions: {
      getRecentlyClosed: vi.fn(async () => closed.slice(0, 1)),
      restore: vi.fn(async (sessionId: string) => ({ lastModified: 1_700_000_000_000, tab: { ...tab(9), sessionId } })),
    },
    notifications: { create: vi.fn(async (_options: object) => 'note-1') },
    runtime: { getURL: (path: string) => `moz-extension://1b2c3d4e/${path}` },
  };
  vi.stubGlobal('chrome', api);
  const shared = {
    'tabs.list': vi.fn(async () => 'shared tabs.list'),
    'tabs.group': vi.fn(async () => 'shared tabs.group'),
  };
  return { api, shared, handlers: firefoxHandlers(shared as unknown as Handlers) as Handlers };
}

afterEach(() => vi.unstubAllGlobals());

describe('Firefox tabs.list', () => {
  const open = [
    tab(1, { url: 'http://localhost:3000/app' }),
    tab(2, { url: 'http://localhost:5173/' }),
    tab(3, { url: 'https://example.com/docs', windowId: 2, index: 0 }),
    tab(4, { url: 'http://localhost/', windowId: 2, index: 1 }),
  ];

  it('leaves a query without a port to the shared handler', async () => {
    const { handlers, shared, api } = fakeFirefox({ tabs: open });
    for (const filter of [{}, { pinned: true }, { url: '*://*.example.com/*' }, { url: ['http://localhost/*', '<all_urls>'] }]) {
      const query = params('tabs.list', filter);
      await expect(handlers['tabs.list'](query)).resolves.toBe('shared tabs.list');
      expect(shared['tabs.list']).toHaveBeenLastCalledWith(query);
    }
    expect(api.tabs.query).not.toHaveBeenCalled();
  });

  it('finds tabs by port, which a Firefox match pattern cannot name', async () => {
    const { handlers, api, shared } = fakeFirefox({ tabs: open });
    const found = (await handlers['tabs.list'](params('tabs.list', { url: 'http://localhost:3000/*' }))) as { id: number }[];
    expect(found.map((entry) => entry.id)).toEqual([1]);
    expect(api.tabs.query).toHaveBeenCalledWith({ url: 'http://localhost/*' });
    expect(shared['tabs.list']).not.toHaveBeenCalled();
  });

  it('matches the default port of the scheme', async () => {
    const { handlers } = fakeFirefox({ tabs: open });
    const found = (await handlers['tabs.list'](params('tabs.list', { url: 'http://localhost:80/*' }))) as { id: number }[];
    expect(found.map((entry) => entry.id)).toEqual([4]);
  });

  it('treats a wildcard port as any port', async () => {
    const { handlers } = fakeFirefox({ tabs: open });
    const found = (await handlers['tabs.list'](params('tabs.list', { url: 'http://localhost:*/*' }))) as { id: number }[];
    expect(found.map((entry) => entry.id)).toEqual([1, 2, 4]);
  });

  it('combines several patterns without repeating a tab, in window and tab order', async () => {
    const { handlers } = fakeFirefox({ tabs: open });
    const found = (await handlers['tabs.list'](
      params('tabs.list', { url: ['https://example.com/*', 'http://localhost:5173/*', 'http://localhost:3000/*', 'http://localhost:*/app'] }),
    )) as { id: number }[];
    expect(found.map((entry) => entry.id)).toEqual([1, 2, 3, 4]);
  });

  it('keeps the other filters and leaves out the ones not given', async () => {
    const { handlers, api } = fakeFirefox({ tabs: [...open, tab(5, { url: 'http://localhost:3000/pinned', pinned: true, index: 4 })] });
    const found = (await handlers['tabs.list'](params('tabs.list', { url: 'http://localhost:3000/*', pinned: true }))) as { id: number; pinned: boolean }[];
    expect(found).toMatchObject([{ id: 5, pinned: true, url: 'http://localhost:3000/pinned' }]);
    expect(api.tabs.query).toHaveBeenCalledWith({ url: 'http://localhost/*', pinned: true });
  });
});

describe('Firefox tabs.group', () => {
  it('groups unpinned tabs the shared way', async () => {
    const { handlers, shared } = fakeFirefox({ tabs: [tab(1), tab(2)] });
    const request = params('tabs.group', { tabIds: [1, 2], title: 'Docs' });
    await expect(handlers['tabs.group'](request)).resolves.toBe('shared tabs.group');
    expect(shared['tabs.group']).toHaveBeenCalledWith(request);
  });

  it('refuses pinned tabs, which Firefox would silently unpin', async () => {
    const { handlers, shared } = fakeFirefox({ tabs: [tab(1, { pinned: true }), tab(2), tab(3, { pinned: true })] });
    await expect(handlers['tabs.group'](params('tabs.group', { tabIds: [1, 2, 3] }))).rejects.toThrow(
      'Cannot group pinned tabs (1, 3). Unpin them first with firefox_tabs_update.',
    );
    expect(shared['tabs.group']).not.toHaveBeenCalled();
  });

  it('reports a tab that does not exist', async () => {
    const { handlers, shared } = fakeFirefox({ tabs: [tab(1)] });
    await expect(handlers['tabs.group'](params('tabs.group', { tabIds: [1, 7] }))).rejects.toThrow('Invalid tab ID: 7');
    expect(shared['tabs.group']).not.toHaveBeenCalled();
  });
});

describe('Firefox tabs.discard', () => {
  it('reports the tabs it discarded, though Firefox returns nothing', async () => {
    const { handlers } = fakeFirefox({ tabs: [tab(1), tab(2)] });
    await expect(handlers['tabs.discard'](params('tabs.discard', { tabIds: [2, 1] }))).resolves.toMatchObject({
      discarded: [
        { id: 2, discarded: true },
        { id: 1, discarded: true },
      ],
      failed: [],
    });
  });

  it('explains each tab Firefox would not discard', async () => {
    const { handlers, api } = fakeFirefox({ tabs: [tab(1, { active: true }), tab(2, { discarded: true }), tab(3)] });
    await expect(handlers['tabs.discard'](params('tabs.discard', { tabIds: [1, 2, 3, 9] }))).resolves.toMatchObject({
      discarded: [{ id: 3 }],
      failed: [
        { tabId: 1, error: 'Firefox does not discard the active tab.' },
        { tabId: 2, error: 'The tab is already discarded.' },
        { tabId: 9, error: 'Invalid tab ID: 9' },
      ],
    });
    expect(api.tabs.discard.mock.calls.map(([id]) => id)).toEqual([1, 3]);
  });

  it('reports a tab Firefox left loaded for another reason', async () => {
    const { handlers, api } = fakeFirefox({ tabs: [tab(1)] });
    api.tabs.discard.mockImplementation(async () => undefined);
    await expect(handlers['tabs.discard'](params('tabs.discard', { tabIds: [1] }))).resolves.toEqual({
      discarded: [],
      failed: [{ tabId: 1, error: 'Firefox did not discard the tab.' }],
    });
  });
});

describe('Firefox sessions.restore', () => {
  it('restores the session it is given', async () => {
    const { handlers, api } = fakeFirefox();
    await expect(handlers['sessions.restore'](params('sessions.restore', { sessionId: '4' }))).resolves.toMatchObject({ tab: { id: 9, sessionId: '4' } });
    expect(api.sessions.restore).toHaveBeenCalledWith('4');
    expect(api.sessions.getRecentlyClosed).not.toHaveBeenCalled();
  });

  it('picks the most recently closed tab when no session is given, which Firefox requires', async () => {
    const { handlers, api } = fakeFirefox({ closed: [{ tab: { sessionId: '12' } }, { tab: { sessionId: '3' } }] });
    await handlers['sessions.restore'](params('sessions.restore', {}));
    expect(api.sessions.getRecentlyClosed).toHaveBeenCalledWith({ maxResults: 1 });
    expect(api.sessions.restore).toHaveBeenCalledWith('12');
  });

  it('picks a closed window too', async () => {
    const { handlers, api } = fakeFirefox({ closed: [{ window: { sessionId: '8' } }] });
    await handlers['sessions.restore'](params('sessions.restore', {}));
    expect(api.sessions.restore).toHaveBeenCalledWith('8');
  });

  it('says so when nothing was closed', async () => {
    const { handlers, api } = fakeFirefox();
    await expect(handlers['sessions.restore'](params('sessions.restore', {}))).rejects.toThrow('Nothing to restore: Firefox has no recently closed tab or window.');
    expect(api.sessions.restore).not.toHaveBeenCalled();
  });
});

describe('Firefox notifications.create', () => {
  it('sends only the options Firefox accepts', async () => {
    const { handlers, api } = fakeFirefox();
    const request = toolDefinitions['notifications.create'].params.parse({ title: 'Done', message: 'Sorted', contextMessage: 'x', requireInteraction: true, silent: true });
    await expect(handlers['notifications.create'](request)).resolves.toEqual({ notificationId: 'note-1' });
    expect(api.notifications.create).toHaveBeenCalledWith({
      type: 'basic',
      iconUrl: 'moz-extension://1b2c3d4e/icons/icon-128.png',
      title: 'Done',
      message: 'Sorted',
    });
  });
});

describe('Firefox plans', () => {
  const firefoxPlans = () => firefoxHandlers({} as Handlers) as Handlers;

  it('points at the Firefox undo tool', async () => {
    installFakeChrome([{}, {}]);
    await expect(firefoxPlans()['plan.apply'](params('plan.apply', { groups: [{ title: 'A', tabIds: [1, 2] }] }))).resolves.toMatchObject({
      applied: true,
      undo: 'Call firefox_plan_undo to restore the previous layout.',
    });
    await expect(firefoxPlans()['plan.undo']({})).resolves.toMatchObject({ restored: true });
  });

  it('names the Firefox plan tool when there is nothing to undo', async () => {
    installFakeChrome([{}]);
    await expect(firefoxPlans()['plan.undo']({})).rejects.toThrow('Nothing to undo: no firefox_plan_apply has run since the browser started.');
  });
});
