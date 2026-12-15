import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserApis, browsers, methods } from '@agent-browser-bridge/protocol';
import { dispatch, handlers, handlersFor } from './handlers.ts';

let stored: Record<string, unknown>;

beforeEach(() => {
  stored = { bridgeInstanceId: 'abc12345' };
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: async (key: string) => (key in stored ? { [key]: stored[key] } : {}),
        set: async (items: Record<string, unknown>) => void Object.assign(stored, items),
        remove: async (key: string) => void delete stored[key],
      },
    },
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('dispatch', () => {
  it('names this browser instance on behalf of an agent', async () => {
    await expect(dispatch('instance.setName', { name: '  Work ' })).resolves.toEqual({ instanceId: 'abc12345', name: 'Work' });
    expect(stored.bridgeInstanceName).toBe('Work');
    await expect(dispatch('instance.setName', { name: '' })).resolves.toEqual({ instanceId: 'abc12345', name: null });
    expect(stored).not.toHaveProperty('bridgeInstanceName');
  });

  it('rejects an invalid name', async () => {
    await expect(dispatch('instance.setName', { name: 'x'.repeat(41) })).rejects.toThrow(/Invalid params for instance.setName/);
    await expect(dispatch('instance.setName', undefined)).rejects.toThrow(/Invalid params/);
  });

  it('rejects unknown methods', async () => {
    await expect(dispatch('instance.explode', {})).rejects.toThrow('Unknown method: instance.explode');
    await expect(dispatch('instance.explode', {}, 'firefox')).rejects.toThrow('Unknown method: instance.explode');
  });

  it('refuses a tool the browser does not have before touching the browser', async () => {
    await expect(dispatch('page.snapshot', { tabId: 1 }, 'firefox')).rejects.toThrow(
      'Firefox has no firefox_page_snapshot: the extension cannot do this in Firefox.',
    );
    await expect(dispatch('sessions.getDevices', {}, 'firefox')).rejects.toThrow(/^Firefox has no firefox_sessions_get_devices/);
    await expect(dispatch('tabs.group', { tabIds: [1] }, 'safari')).rejects.toThrow(/^Safari has no safari_tabs_group/);
  });

  it('validates params for a tool the browser has', async () => {
    await expect(dispatch('tabs.group', { tabIds: [] }, 'firefox')).rejects.toThrow(/Invalid params for tabs.group/);
    await expect(dispatch('tabs.close', {}, 'chrome')).rejects.toThrow(/Invalid params for tabs.close/);
  });

  it('names this browser instance in every browser', async () => {
    for (const browser of browsers) {
      await expect(dispatch('instance.setName', { name: browser }, browser)).resolves.toEqual({ instanceId: 'abc12345', name: browser });
    }
  });

  it('runs the handler of the browser it is in', async () => {
    const tabs = [{ id: 4, windowId: 1, index: 0, pinned: true, discarded: false, active: false }];
    vi.stubGlobal('chrome', {
      tabs: {
        get: async (id: number) => tabs.find((tab) => tab.id === id),
        discard: async () => undefined,
      },
    });
    await expect(dispatch('tabs.discard', { tabIds: [4] }, 'firefox')).resolves.toEqual({
      discarded: [],
      failed: [{ tabId: 4, error: 'Firefox did not discard the tab.' }],
    });
    await expect(dispatch('tabs.discard', { tabIds: [4] }, 'chrome')).resolves.toEqual({
      discarded: [],
      failed: [{ tabId: 4, error: 'The browser did not discard the tab.' }],
    });
  });
});

describe('handlersFor', () => {
  it('has a handler for every method in every browser', () => {
    for (const browser of browsers) expect(Object.keys(handlersFor(browser)).sort(), browser).toEqual([...methods].sort());
  });

  it('gives Chrome and Safari the shared handlers unchanged', () => {
    expect(handlersFor('chrome')).toEqual(handlers);
    expect(handlersFor('safari')).toEqual(handlers);
  });

  it('replaces only handlers for tools Firefox has', () => {
    const firefox = handlersFor('firefox');
    const replaced = methods.filter((method) => firefox[method] !== handlers[method]);
    expect(replaced).toEqual(['tabs.list', 'tabs.group', 'tabs.discard', 'plan.apply', 'plan.undo', 'tabs.navigate', 'sessions.restore', 'notifications.create']);
    expect(replaced.filter((method) => !(browserApis.firefox as readonly string[]).includes(method))).toEqual([]);
  });
});
