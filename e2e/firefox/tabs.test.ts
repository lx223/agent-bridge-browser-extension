import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tab, TabGroup } from '../support/harness.ts';
import { startFirefoxHarness, type FirefoxHarness } from '../support/firefox/harness.ts';

interface WindowSummary {
  id: number;
  type: string;
  state: string;
  tabCount: number;
}

interface DiscardResult {
  discarded: Array<Tab & { discarded: boolean }>;
  failed: Array<{ tabId: number; error: string }>;
}

let harness: FirefoxHarness;

beforeAll(async () => {
  harness = await startFirefoxHarness();
});

afterAll(async () => {
  await harness?.close();
});

const call = <T>(tool: string, args?: Record<string, unknown>) => harness.agent.call<T>(tool, args);
const tabs = (filter?: Record<string, unknown>) => call<Tab[]>('firefox_tabs_list', filter);
const groups = () => call<TabGroup[]>('firefox_tab_groups_list');
const titled = async (title: string) => (await groups()).find((group) => group.title === title);
const idsOf = (listed: Tab[]) => listed.map((tab) => tab.id);

async function openThree() {
  const opened: Tab[] = [];
  for (const name of ['form.html', 'second.html', 'form.html']) opened.push(await harness.openFixture(name));
  return opened;
}

async function closeAllButOne() {
  const all = await tabs();
  if (all.length > 1) await call('firefox_tabs_close', { tabIds: idsOf(all.slice(1)) });
}

describe('tab management in Firefox through the built server and extension', () => {
  it('lists windows and opened tabs', async () => {
    const tab = await harness.openFixture('second.html');
    expect(tab).toMatchObject({ title: 'Second page', url: harness.fixture('second.html'), loaded: true, groupId: null });

    const windows = await call<WindowSummary[]>('firefox_windows_list');
    const owner = windows.find((window) => window.id === tab.windowId)!;
    expect(owner.type).toBe('normal');

    const inWindow = await tabs({ windowId: tab.windowId });
    expect(inWindow).toHaveLength(owner.tabCount);
    expect(idsOf(inWindow)).toContain(tab.id);
    await closeAllButOne();
  });

  it('filters tabs by a url that names the port, which Firefox match patterns cannot', async () => {
    const [a, b, c] = await openThree();
    const { port } = new URL(harness.fixture(''));

    expect(idsOf(await tabs({ url: harness.fixture('second.html') }))).toEqual([b!.id]);
    expect(idsOf(await tabs({ url: `http://127.0.0.1:${port}/*` }))).toEqual([a!.id, b!.id, c!.id]);
    expect(idsOf(await tabs({ url: 'http://127.0.0.1:*/form.html' }))).toEqual([a!.id, c!.id]);
    expect(await tabs({ url: `http://127.0.0.1:${Number(port) === 1 ? 2 : 1}/*` })).toEqual([]);
    expect(idsOf(await tabs({ url: [harness.fixture('second.html'), 'http://127.0.0.1/form.html'] }))).toEqual([a!.id, b!.id, c!.id]);
    expect(idsOf(await tabs({ url: 'http://127.0.0.1/*', active: true }))).toEqual([c!.id]);
    await closeAllButOne();
  });

  it('filters tabs by title and state', async () => {
    const [a, b] = await openThree();
    expect(idsOf(await tabs({ title: 'Second*' }))).toEqual([b!.id]);
    await call('firefox_tabs_group', { tabIds: [a!.id], title: 'Filtered' });
    expect(idsOf(await tabs({ groupId: (await titled('Filtered'))!.id }))).toEqual([a!.id]);
    await closeAllButOne();
  });

  it('groups, updates, moves and ungroups tabs', async () => {
    const [a, b, c] = await openThree();
    const created = await call<TabGroup>('firefox_tabs_group', { tabIds: [a!.id, b!.id], title: 'Research', color: 'blue' });
    expect(created).toMatchObject({ title: 'Research', color: 'blue', collapsed: false, tabIds: [a!.id, b!.id] });

    const added = await call<TabGroup>('firefox_tabs_group', { tabIds: [c!.id], groupId: created.id });
    expect(added.tabIds).toEqual([a!.id, b!.id, c!.id]);

    const updated = await call<TabGroup>('firefox_tab_groups_update', { groupId: created.id, title: 'Reading', color: 'green', collapsed: true });
    expect(updated).toMatchObject({ id: created.id, title: 'Reading', color: 'green', collapsed: true });
    expect(await titled('Reading')).toMatchObject({ color: 'green', tabIds: [a!.id, b!.id, c!.id] });

    await call('firefox_tab_groups_move', { groupId: created.id, index: 0 });
    expect(idsOf(await tabs()).slice(0, 3)).toEqual([a!.id, b!.id, c!.id]);

    const ungrouped = await call<{ ungrouped: number[] }>('firefox_tabs_ungroup', { tabIds: [a!.id, b!.id, c!.id] });
    expect(ungrouped.ungrouped).toEqual([a!.id, b!.id, c!.id]);
    expect(await groups()).toEqual([]);

    const moved = await call<Tab[]>('firefox_tabs_move', { tabIds: [c!.id], index: 0 });
    expect(moved[0]).toMatchObject({ id: c!.id, index: 0 });
    expect((await tabs())[0]!.id).toBe(c!.id);
    await closeAllButOne();
  });

  it('refuses to group a pinned tab instead of letting Firefox unpin it', async () => {
    const [a, b] = await openThree();
    await call('firefox_tabs_update', { tabId: a!.id, pinned: true });

    const refused = await harness.agent.raw('firefox_tabs_group', { tabIds: [a!.id, b!.id], title: 'Pinned' });
    expect(refused.isError).toBe(true);
    expect(refused.text).toBe(`Cannot group pinned tabs (${a!.id}). Unpin them first with firefox_tabs_update.`);
    expect(await groups()).toEqual([]);
    expect(idsOf(await tabs({ pinned: true }))).toEqual([a!.id]);

    await call('firefox_tabs_update', { tabId: a!.id, pinned: false });
    expect(await call<TabGroup>('firefox_tabs_group', { tabIds: [a!.id, b!.id], title: 'Unpinned' })).toMatchObject({ tabIds: [a!.id, b!.id] });
    await call('firefox_tabs_ungroup', { tabIds: [a!.id, b!.id] });
    await closeAllButOne();
  });

  it('previews, applies and undoes a tab plan, naming the Firefox tools', async () => {
    const [a, b, c] = await openThree();
    const plan = {
      groups: [
        { title: 'Forms', color: 'purple', tabIds: [a!.id, c!.id] },
        { title: 'Other', tabIds: [b!.id] },
      ],
    };

    await call('firefox_plan_apply', { ...plan, dryRun: true });
    expect(await groups()).toEqual([]);

    await call('firefox_plan_apply', plan);
    expect(await titled('Forms')).toMatchObject({ color: 'purple', tabIds: [a!.id, c!.id] });
    expect(await titled('Other')).toMatchObject({ tabIds: [b!.id] });

    await call('firefox_plan_undo');
    expect(await groups()).toEqual([]);
    expect((await tabs()).map((tab) => tab.groupId)).not.toContainEqual(expect.any(Number));

    const nothingLeft = await harness.agent.raw('firefox_plan_undo');
    expect(nothingLeft.isError).toBe(true);
    expect(nothingLeft.text).toContain('firefox_plan_apply');
    expect(nothingLeft.text).not.toContain('chrome_');
    await closeAllButOne();
  });

  it('closes tabs', async () => {
    const [a, b, c] = await openThree();
    const closed = await call<{ closed: number[] }>('firefox_tabs_close', { tabIds: [a!.id, b!.id] });
    expect(closed.closed).toEqual([a!.id, b!.id]);
    const remaining = idsOf(await tabs());
    expect(remaining).toContain(c!.id);
    expect(remaining).not.toContain(a!.id);
    expect(remaining).not.toContain(b!.id);
    await closeAllButOne();
  });

  it('updates and duplicates tabs', async () => {
    const [a] = await openThree();
    expect(await call<Tab>('firefox_tabs_update', { tabId: a!.id, active: true, muted: true })).toMatchObject({ id: a!.id, active: true, muted: true });
    expect(await call<Tab>('firefox_tabs_update', { tabId: a!.id, pinned: true })).toMatchObject({ pinned: true });
    expect(idsOf(await tabs({ pinned: true }))).toEqual([a!.id]);
    await call('firefox_tabs_update', { tabId: a!.id, pinned: false });

    const copy = await call<Tab>('firefox_tabs_duplicate', { tabId: a!.id });
    expect(copy.id).not.toBe(a!.id);
    await expect.poll(async () => (await tabs()).find((tab) => tab.id === copy.id)?.url).toBe(harness.fixture('form.html'));
    await closeAllButOne();
  });

  it('navigates, reloads and steps through history', async () => {
    const tab = await harness.openFixture('form.html');
    const second = await call<Tab>('firefox_tabs_navigate', { tabId: tab.id, to: harness.fixture('second.html') });
    expect(second).toMatchObject({ id: tab.id, url: harness.fixture('second.html'), title: 'Second page', loaded: true });

    expect(await call<Tab>('firefox_tabs_navigate', { tabId: tab.id, to: 'reload' })).toMatchObject({ url: harness.fixture('second.html'), loaded: true });
    expect(await call<Tab>('firefox_tabs_navigate', { tabId: tab.id, to: 'back' })).toMatchObject({ url: harness.fixture('form.html'), loaded: true });
    expect(await call<Tab>('firefox_tabs_navigate', { tabId: tab.id, to: 'forward' })).toMatchObject({ url: harness.fixture('second.html'), loaded: true });
    await closeAllButOne();
  });

  it('says so at either end of a tab’s history instead of waiting for a page that never loads', async () => {
    const tab = await harness.openFixture('form.html');
    await call('firefox_tabs_navigate', { tabId: tab.id, to: harness.fixture('second.html') });

    const started = Date.now();
    const forward = await harness.agent.raw('firefox_tabs_navigate', { tabId: tab.id, to: 'forward' });
    expect(forward.isError).toBe(true);
    expect(forward.text).toBe('Cannot go forward: the tab did not move, so it is on the last page of its history.');
    expect(Date.now() - started).toBeLessThan(10_000);

    await call('firefox_tabs_navigate', { tabId: tab.id, to: 'back' });
    const back = await harness.agent.raw('firefox_tabs_navigate', { tabId: tab.id, to: 'back' });
    expect(back.isError).toBe(true);
    expect(back.text).toBe('Cannot go back: the tab did not move, so it is on the first page of its history.');
    expect((await tabs()).find((listed) => listed.id === tab.id)?.url).toBe(harness.fixture('form.html'));
    await closeAllButOne();
  });

  it('waits for a tab to reach a page, and stops when it closes or time runs out', async () => {
    const tab = await harness.openFixture('form.html');
    const arrived = call<Tab>('firefox_tabs_wait_for', { tabId: tab.id, url: '*/second.html', timeoutMs: 10_000 });
    await call('firefox_tabs_navigate', { tabId: tab.id, to: harness.fixture('second.html') });
    await expect(arrived).resolves.toMatchObject({ id: tab.id, url: harness.fixture('second.html') });

    const late = await harness.agent.raw('firefox_tabs_wait_for', { tabId: tab.id, url: '*/never.html', timeoutMs: 200 });
    expect(late.isError).toBe(true);
    expect(late.text).toContain(`Timed out after 200ms waiting for tab ${tab.id} to match url "*/never.html". It is at url "${harness.fixture('second.html')}"`);

    const closed = harness.agent.raw('firefox_tabs_wait_for', { tabId: tab.id, url: '*/never.html' });
    await call('firefox_tabs_close', { tabIds: [tab.id] });
    expect((await closed).text).toBe(`Tab ${tab.id} was closed before its url "*/never.html" matched.`);
  });

  it('discards background tabs and says why the others stay loaded', async () => {
    const [background, , active] = await openThree();

    const first = await call<DiscardResult>('firefox_tabs_discard', { tabIds: [background!.id, active!.id, 999_999_999] });
    expect(first.discarded).toEqual([expect.objectContaining({ id: background!.id, discarded: true })]);
    expect(first.failed).toEqual([
      { tabId: active!.id, error: 'Firefox does not discard the active tab.' },
      { tabId: 999_999_999, error: 'Invalid tab ID: 999999999' },
    ]);

    const again = await call<DiscardResult>('firefox_tabs_discard', { tabIds: [background!.id] });
    expect(again).toEqual({ discarded: [], failed: [{ tabId: background!.id, error: 'The tab is already discarded.' }] });
    expect(idsOf(await tabs({ discarded: true }))).toEqual([background!.id]);
    await closeAllButOne();
  });

  it('creates, updates and closes windows', async () => {
    const created = await call<{ id: number; type: string; tabs: Tab[] }>('firefox_windows_create', {
      url: [harness.fixture('form.html'), harness.fixture('second.html')],
    });
    expect(created.type).toBe('normal');
    expect(created.tabs).toHaveLength(2);

    const updated = await call<WindowSummary>('firefox_windows_update', { windowId: created.id, state: 'normal', drawAttention: true });
    expect(updated).toMatchObject({ id: created.id, state: 'normal' });

    const moved = await call<{ id: number; tabs: Tab[] }>('firefox_windows_create', { tabId: created.tabs[1]!.id });
    expect(idsOf(moved.tabs)).toEqual([created.tabs[1]!.id]);

    expect(await call('firefox_windows_remove', { windowId: created.id })).toEqual({ closed: created.id });
    await call('firefox_windows_remove', { windowId: moved.id });
    const windows = await call<WindowSummary[]>('firefox_windows_list');
    expect(windows.map((window) => window.id)).not.toContain(created.id);
    expect(windows.map((window) => window.id)).not.toContain(moved.id);
  });

  it('reports browser errors as tool errors', async () => {
    const missing = await harness.agent.raw('firefox_tabs_close', { tabIds: [999_999_999] });
    expect(missing.isError).toBe(true);
    expect(missing.text).toBe('Invalid tab ID: 999999999');

    const privileged = await harness.agent.raw('firefox_tabs_create', { url: 'about:config' });
    expect(privileged.isError).toBe(true);
    expect(privileged.text).toBe('Illegal URL: about:config');
  });
});
