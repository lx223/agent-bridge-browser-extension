import { describe, expect, it } from 'vitest';
import { toolDefinitions } from './index.ts';

const released: Record<string, boolean> = {
  'windows.list': true,
  'windows.create': false,
  'windows.update': false,
  'windows.remove': false,
  'tabs.list': true,
  'tabGroups.list': true,
  'tabs.group': false,
  'tabGroups.update': false,
  'tabs.ungroup': false,
  'tabs.move': false,
  'tabGroups.move': false,
  'tabs.close': false,
  'tabs.update': false,
  'tabs.discard': false,
  'tabs.duplicate': false,
  'plan.apply': false,
  'plan.undo': false,
  'tabs.create': false,
  'tabs.navigate': false,
  'tabs.waitFor': true,
  'history.search': true,
  'history.getVisits': true,
  'sessions.getRecentlyClosed': true,
  'sessions.getDevices': true,
  'sessions.restore': false,
  'readingList.query': true,
  'readingList.addEntry': false,
  'readingList.updateEntry': false,
  'readingList.removeEntry': false,
  'bookmarks.search': true,
  'bookmarks.getRecent': true,
  'bookmarks.getChildren': true,
  'bookmarks.getSubTree': true,
  'bookmarks.create': false,
  'bookmarks.update': false,
  'bookmarks.move': false,
  'bookmarks.remove': false,
  'bookmarks.removeTree': false,
  'downloads.search': true,
  'downloads.download': false,
  'downloads.show': false,
  'downloads.erase': false,
  'topSites.get': true,
  'search.query': false,
  'notifications.create': false,
  'notifications.clear': false,
  'page.snapshot': true,
  'page.click': false,
  'page.hover': false,
  'page.type': false,
  'page.pressKey': false,
  'page.scroll': false,
  'page.screenshot': true,
  'page.waitFor': true,
  'page.evaluate': false,
  'page.listTools': true,
  'page.callTool': false,
  'cdp.send': false,
  'cdp.detach': false,
};

const flagOf = (method: string) => (method in toolDefinitions ? toolDefinitions[method as keyof typeof toolDefinitions].readOnly : undefined);

describe('read-only flags of released methods', () => {
  it('never change, so servers and extensions of different versions agree on which calls are safe to repeat', () => {
    const changed = Object.entries(released)
      .filter(([method, readOnly]) => flagOf(method) !== readOnly)
      .map(([method, readOnly]) => `${method}: released as readOnly ${readOnly}, now ${flagOf(method) ?? 'removed'}`);
    expect(
      changed,
      'A released method changed its readOnly flag or was removed. Add a method under a new name instead; see assumption A1 in docs/promises.md.',
    ).toEqual([]);
  });

  it('are recorded for every method', () => {
    const unrecorded = Object.keys(toolDefinitions).filter((method) => !(method in released));
    expect(unrecorded, 'Record each new method and its readOnly flag in released.').toEqual([]);
  });
});
