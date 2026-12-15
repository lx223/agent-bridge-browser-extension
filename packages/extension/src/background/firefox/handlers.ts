import { browserToolName, type Method } from '@agent-browser-bridge/protocol';
import { definedOnly } from '../definedOnly.ts';
import type { Handlers } from '../handlers.ts';
import { navigateTab } from '../navigation.ts';
import { applyPlan, undoLastPlan } from '../plan.ts';
import { serializeSession, serializeTab } from '../serialize.ts';
import { notificationOptions } from '../traits.ts';
import { stepFirefoxHistory } from './history.ts';
import { namesPort, portOf, splitPort } from './urlPatterns.ts';

const NOTIFICATION_ICON = 'icons/icon-128.png';

const toolName = (method: Method) => browserToolName('firefox', method);
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));
const byPosition = (a: chrome.tabs.Tab, b: chrome.tabs.Tab) => a.windowId - b.windowId || a.index - b.index;

async function mostRecentlyClosed(): Promise<string> {
  const [latest] = await chrome.sessions.getRecentlyClosed({ maxResults: 1 });
  const sessionId = latest?.tab?.sessionId ?? latest?.window?.sessionId;
  if (!sessionId) throw new Error('Nothing to restore: Firefox has no recently closed tab or window.');
  return sessionId;
}

async function discard(tabId: number): Promise<{ tab: chrome.tabs.Tab } | { error: string }> {
  try {
    const before = await chrome.tabs.get(tabId);
    if (before.discarded) return { error: 'The tab is already discarded.' };
    await chrome.tabs.discard(tabId);
    const after = await chrome.tabs.get(tabId);
    if (after.discarded) return { tab: after };
    return { error: after.active ? 'Firefox does not discard the active tab.' : 'Firefox did not discard the tab.' };
  } catch (err) {
    return { error: messageOf(err) };
  }
}

export function firefoxHandlers(shared: Handlers): Partial<Handlers> {
  return {
    'tabs.list': async ({ url, ...filter }) => {
      const patterns = url === undefined ? [] : [url].flat();
      if (!patterns.some(namesPort)) return shared['tabs.list']({ url, ...filter });
      const found = new Map<number, chrome.tabs.Tab>();
      for (const { pattern, port } of patterns.map(splitPort)) {
        const tabs = await chrome.tabs.query(definedOnly({ ...filter, url: pattern }));
        for (const tab of tabs) {
          if (tab.id !== undefined && (port === undefined || portOf(tab.url) === port)) found.set(tab.id, tab);
        }
      }
      return [...found.values()].sort(byPosition).map(serializeTab);
    },

    'tabs.group': async (params) => {
      const tabs = await Promise.all(params.tabIds.map((tabId) => chrome.tabs.get(tabId)));
      const pinned = tabs.filter((tab) => tab.pinned).map((tab) => tab.id);
      if (pinned.length) {
        throw new Error(`Cannot group pinned tabs (${pinned.join(', ')}). Unpin them first with ${toolName('tabs.update')}.`);
      }
      return shared['tabs.group'](params);
    },

    'tabs.discard': async ({ tabIds }) => {
      const discarded: ReturnType<typeof serializeTab>[] = [];
      const failed: { tabId: number; error: string }[] = [];
      for (const tabId of tabIds) {
        const outcome = await discard(tabId);
        if ('tab' in outcome) discarded.push(serializeTab(outcome.tab));
        else failed.push({ tabId, error: outcome.error });
      }
      return { discarded, failed };
    },

    'sessions.restore': async ({ sessionId }) => serializeSession(await chrome.sessions.restore(sessionId ?? (await mostRecentlyClosed()))),

    'tabs.navigate': (params) => navigateTab(params, stepFirefoxHistory),

    'plan.apply': (plan) => applyPlan(plan, toolName),
    'plan.undo': () => undoLastPlan(toolName),

    'notifications.create': async (options) => ({
      notificationId: await chrome.notifications.create(
        notificationOptions('firefox', { type: 'basic' as const, iconUrl: chrome.runtime.getURL(NOTIFICATION_ICON), ...definedOnly(options) }),
      ),
    }),
  };
}
