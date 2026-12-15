import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tab } from '../support/harness.ts';
import { startFirefoxHarness, type FirefoxHarness } from '../support/firefox/harness.ts';

interface HistoryItem {
  url: string;
  title: string;
  lastVisitTime: number;
  visitCount: number;
}

interface VisitItem {
  visitTime: number;
  transition: string;
}

interface SessionTab extends Tab {
  sessionId: string;
}

interface Session {
  lastModified: number;
  tab?: SessionTab;
  window?: { sessionId: string; tabs: SessionTab[] };
}

interface BookmarkNode {
  id: string;
  parentId?: string;
  title: string;
  url?: string;
  children?: BookmarkNode[];
}

interface DownloadItem {
  id: number;
  url: string;
  filename: string;
  state: string;
  exists: boolean;
}

const ROOT = 'root________';
const TOOLBAR = 'toolbar_____';
const OTHER_BOOKMARKS = 'unfiled_____';

let harness: FirefoxHarness;

beforeAll(async () => {
  harness = await startFirefoxHarness();
});

afterAll(async () => {
  await harness?.close();
});

const call = <T>(tool: string, args?: Record<string, unknown>) => harness.agent.call<T>(tool, args);
const tabs = () => call<Tab[]>('firefox_tabs_list');
const searchHistory = (args: Record<string, unknown>) => call<HistoryItem[]>('firefox_history_search', args);
const recentlyClosed = () => call<Session[]>('firefox_sessions_get_recently_closed');

describe('history and sessions in Firefox', () => {
  it('says there is nothing to restore before anything was closed', async () => {
    const result = await harness.agent.raw('firefox_sessions_restore');
    expect(result.isError).toBe(true);
    expect(result.text).toBe('Nothing to restore: Firefox has no recently closed tab or window.');
  });

  it('searches history and lists visits to a page', async () => {
    const startTime = Date.now() - 60_000;
    await harness.openFixture('second.html');
    const url = harness.fixture('second.html');

    await expect.poll(async () => (await searchHistory({ text: 'Second page', startTime })).map((item) => item.url)).toContain(url);
    const [item] = (await searchHistory({ text: 'Second page', startTime })).filter((entry) => entry.url === url);
    expect(item).toMatchObject({ title: 'Second page', visitCount: expect.any(Number) });
    expect(item!.lastVisitTime).toBeGreaterThanOrEqual(startTime);
    expect(item).not.toHaveProperty('typedCount');

    expect(await searchHistory({ text: 'Second page', startTime: 1, endTime: startTime })).toEqual([]);
    const reversed = await harness.agent.raw('firefox_history_search', { text: 'Second page', startTime, endTime: startTime - 1 });
    expect(reversed.isError).toBe(true);
    expect(reversed.text).toBe('The startTime cannot be after the endTime');

    const visits = await call<VisitItem[]>('firefox_history_get_visits', { url });
    expect(visits.length).toBeGreaterThan(0);
    expect(visits[0]).toMatchObject({ visitTime: expect.any(Number), transition: expect.any(String) });
  });

  it('lists a closed tab, timed in milliseconds, and restores it by session id', async () => {
    const closedAfter = Date.now() - 1_000;
    const tab = await harness.openFixture('form.html');
    await call('firefox_tabs_close', { tabIds: [tab.id] });

    await expect.poll(async () => (await recentlyClosed())[0]?.tab?.url).toBe(harness.fixture('form.html'));
    const [latest] = await recentlyClosed();
    expect(latest!.lastModified).toBeGreaterThanOrEqual(closedAfter);
    expect(latest!.tab!.sessionId).toEqual(expect.any(String));

    const restored = await call<Session>('firefox_sessions_restore', { sessionId: latest!.tab!.sessionId });
    expect(restored.tab).toMatchObject({ id: expect.any(Number) });
    await expect.poll(async () => (await tabs()).find((listed) => listed.id === restored.tab!.id)?.url).toBe(harness.fixture('form.html'));
    await call('firefox_tabs_close', { tabIds: [restored.tab!.id] });
  });

  it('restores the most recently closed tab without a session id, which Firefox itself requires', async () => {
    const tab = await harness.openFixture('second.html');
    await call('firefox_tabs_close', { tabIds: [tab.id] });
    await expect.poll(async () => (await recentlyClosed())[0]?.tab?.url).toBe(harness.fixture('second.html'));

    const restored = await call<Session>('firefox_sessions_restore');
    await expect.poll(async () => (await tabs()).find((listed) => listed.id === restored.tab!.id)?.url).toBe(harness.fixture('second.html'));
    await call('firefox_tabs_close', { tabIds: [restored.tab!.id] });
  });

  it('reports an unknown session id as a tool error', async () => {
    const result = await harness.agent.raw('firefox_sessions_restore', { sessionId: 'missing' });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/Invalid sessionId: missing/);
  });
});

describe('bookmarks, downloads, search and notifications in Firefox', () => {
  it('creates, finds, moves, renames and removes bookmarks under Firefox’s own folder ids', async () => {
    const roots = await call<BookmarkNode[]>('firefox_bookmarks_get_children', { id: ROOT });
    expect(roots.map((node) => node.id)).toEqual(expect.arrayContaining([TOOLBAR, OTHER_BOOKMARKS]));

    const folder = await call<BookmarkNode>('firefox_bookmarks_create', { title: 'Acme renewal' });
    expect(folder.url).toBeUndefined();
    expect(folder.parentId).toBe(OTHER_BOOKMARKS);
    const url = harness.fixture('form.html');
    const bookmark = await call<BookmarkNode>('firefox_bookmarks_create', { parentId: folder.id, title: 'Renewal form', url });
    expect(bookmark).toMatchObject({ parentId: folder.id, url });

    expect((await call<BookmarkNode[]>('firefox_bookmarks_search', { query: 'Renewal' })).map((node) => node.id)).toContain(bookmark.id);
    expect((await call<BookmarkNode[]>('firefox_bookmarks_search', { url })).map((node) => node.id)).toEqual([bookmark.id]);
    expect((await call<BookmarkNode[]>('firefox_bookmarks_get_recent', { numberOfItems: 1 }))[0]!.id).toBe(bookmark.id);

    const renamed = await call<BookmarkNode>('firefox_bookmarks_update', { id: bookmark.id, title: 'Signed renewal' });
    expect(renamed.title).toBe('Signed renewal');
    const moved = await call<BookmarkNode>('firefox_bookmarks_move', { id: bookmark.id, parentId: TOOLBAR });
    expect(moved.parentId).toBe(TOOLBAR);
    await call('firefox_bookmarks_move', { id: bookmark.id, parentId: folder.id });

    const [tree] = await call<BookmarkNode[]>('firefox_bookmarks_get_sub_tree', { id: folder.id });
    expect(tree!.children!.map((node) => node.id)).toEqual([bookmark.id]);

    expect((await harness.agent.raw('firefox_bookmarks_remove', { id: folder.id })).isError).toBe(true);
    await call('firefox_bookmarks_remove', { id: bookmark.id });
    await call('firefox_bookmarks_remove_tree', { id: folder.id });
    expect(await call('firefox_bookmarks_search', { title: 'Acme renewal' })).toEqual([]);
  });

  it('downloads a file, finds it, shows it and erases it from the list', async () => {
    const { downloadId } = await call<{ downloadId: number }>('firefox_downloads_download', {
      url: harness.fixture('second.html'),
      filename: 'agent-bridge-download.html',
      conflictAction: 'overwrite',
    });
    const find = async () => (await call<DownloadItem[]>('firefox_downloads_search', { id: downloadId }))[0];
    await expect.poll(async () => (await find())?.state).toBe('complete');
    const item = (await find())!;
    expect(item).toMatchObject({ url: harness.fixture('second.html'), exists: true, filename: join(harness.downloads, 'agent-bridge-download.html') });
    expect(existsSync(item.filename)).toBe(true);

    const byUrl = await call<DownloadItem[]>('firefox_downloads_search', { urlRegex: 'second\\.html$', state: 'complete' });
    expect(byUrl.map((download) => download.id)).toContain(downloadId);

    expect(await call('firefox_downloads_show', { downloadId })).toEqual({ shown: downloadId });
    expect(await call('firefox_downloads_erase', { downloadId })).toEqual({ erased: [downloadId] });
    expect(await find()).toBeUndefined();
  });

  it('refuses the download conflict choice Firefox has not implemented', async () => {
    const result = await harness.agent.raw('firefox_downloads_download', { url: harness.fixture('second.html'), conflictAction: 'prompt' });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/conflictAction/);
    expect(await call('firefox_downloads_search', { urlRegex: 'second\\.html$' })).toEqual([]);
  });

  it('lists the most visited sites', async () => {
    const sites = await call<Array<{ url: string; title: string }>>('firefox_top_sites_get');
    for (const site of sites) expect(site).toMatchObject({ url: expect.any(String), title: expect.any(String) });
  });

  it('searches with the default search engine in a new tab', async () => {
    const before = (await tabs()).map((tab) => tab.id);
    expect(await call('firefox_search_query', { text: 'agent bridge e2e' })).toEqual({ searched: 'agent bridge e2e', disposition: 'NEW_TAB' });
    await expect.poll(async () => (await tabs()).find((tab) => !before.includes(tab.id))?.url ?? '').toMatch(/agent(\+|%20)bridge(\+|%20)e2e/);
    const opened = (await tabs()).filter((tab) => !before.includes(tab.id));
    await call('firefox_tabs_close', { tabIds: opened.map((tab) => tab.id) });
  });

  it('shows a notification without the options Firefox rejects, and clears it', async () => {
    const { notificationId } = await call<{ notificationId: string }>('firefox_notifications_create', {
      title: 'Tabs organised',
      message: 'Grouped 12 tabs into 3 groups.',
      priority: 1,
    });
    expect(notificationId).toEqual(expect.any(String));
    expect(await call('firefox_notifications_clear', { notificationId })).toEqual({ cleared: expect.any(Boolean) });
    expect(await call('firefox_notifications_clear', { notificationId })).toEqual({ cleared: false });
  });
});
