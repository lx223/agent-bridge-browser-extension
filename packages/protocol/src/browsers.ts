import { z } from 'zod';
import { methods, toolDefinitions, type Method } from './tools.ts';

export const browserApis = {
  chrome: methods,
  safari: [
    'windows.list',
    'windows.create',
    'windows.update',
    'windows.remove',
    'tabs.list',
    'tabs.move',
    'tabs.close',
    'tabs.update',
    'tabs.duplicate',
    'tabs.create',
    'tabs.navigate',
    'tabs.waitFor',
  ],
  firefox: [
    'windows.list',
    'windows.create',
    'windows.update',
    'windows.remove',
    'tabs.list',
    'tabGroups.list',
    'tabs.group',
    'tabGroups.update',
    'tabs.ungroup',
    'tabs.move',
    'tabGroups.move',
    'tabs.close',
    'tabs.update',
    'tabs.discard',
    'tabs.duplicate',
    'plan.apply',
    'plan.undo',
    'tabs.create',
    'tabs.navigate',
    'tabs.waitFor',
    'history.search',
    'history.getVisits',
    'sessions.getRecentlyClosed',
    'sessions.restore',
    'bookmarks.search',
    'bookmarks.getRecent',
    'bookmarks.getChildren',
    'bookmarks.getSubTree',
    'bookmarks.create',
    'bookmarks.update',
    'bookmarks.move',
    'bookmarks.remove',
    'bookmarks.removeTree',
    'downloads.search',
    'downloads.download',
    'downloads.show',
    'downloads.erase',
    'topSites.get',
    'search.query',
    'notifications.create',
    'notifications.clear',
  ],
} as const satisfies Record<string, readonly Method[]>;

export type Browser = keyof typeof browserApis;
export const browsers = Object.keys(browserApis) as Browser[];
export const browserLabels: Record<Browser, string> = { chrome: 'Chrome', safari: 'Safari', firefox: 'Firefox' };

export const extensionSchemes: Record<Browser, string> = {
  chrome: 'chrome-extension:',
  safari: 'safari-web-extension:',
  firefox: 'moz-extension:',
};

export const extensionOrigin = (browser: Browser, extensionId = '') => `${extensionSchemes[browser]}//${extensionId}`;

export function browserOfExtensionUrl(url: string): Browser | undefined {
  return browsers.find((browser) => url.startsWith(extensionOrigin(browser)));
}

export const isBrowser = (value: string): value is Browser => Object.hasOwn(browserApis, value);

export const browserSupports = (browser: Browser, method: string): method is Method =>
  (browserApis[browser] as readonly string[]).includes(method);

export const listOf = (items: readonly string[], conjunction: 'and' | 'or' = 'and') => {
  if (items.length < 3) return items.join(` ${conjunction} `);
  return `${items.slice(0, -1).join(', ')} ${conjunction} ${items.at(-1)}`;
};

interface BrowserVariant {
  description?: string;
  unsupportedParams?: readonly string[];
  params?: Record<string, z.ZodType>;
}

const NAVIGATE_WITHOUT_DEBUGGER =
  'Navigate a tab: pass url to load a page, or "back", "forward" or "reload". Waits for the page to finish loading (up to timeoutMs).';

const browserVariants: { [B in Browser]?: { [M in (typeof browserApis)[B][number]]?: BrowserVariant } } = {
  safari: {
    'windows.update': {
      description: 'Focus a window, change its state (normal, minimized, maximized, fullscreen), or move and resize it.',
      unsupportedParams: ['drawAttention'],
    },
    'windows.remove': {
      description: 'Close a window and every tab in it. Safari tools cannot reopen it; confirm with the user first.',
    },
    'tabs.list': {
      description:
        'List open tabs (id, windowId, index, title, url, pinned, active, audible, muted). Every filter is optional and they combine. title and url accept * wildcards; url takes match patterns such as "*://*.example.com/*". Safari reports a title and url only for websites the extension has access to.',
      unsupportedParams: ['groupId', 'discarded'],
    },
    'tabs.update': {
      description:
        'Switch to a tab (active), pin or unpin it, or mute or unmute it. Activating a tab does not focus its window; use safari_windows_update for that. Use safari_tabs_navigate to load a URL.',
      unsupportedParams: ['autoDiscardable'],
    },
    'tabs.navigate': { description: NAVIGATE_WITHOUT_DEBUGGER },
    'tabs.waitFor': {
      description:
        "Wait until a tab's url or title matches, for example until the user has signed in and the page moves on. Pass url, title or both; each matches the whole value, ignores case and accepts * wildcards, such as \"https://example.com/account*\". Returns the tab as soon as it matches, at once if it already does. Fails when the tab closes or timeoutMs passes (default 2 minutes, at most 10). Safari reports a title and url only for websites the extension has access to, so a tab on any other website never matches.",
    },
  },
  firefox: {
    'windows.create': { unsupportedParams: ['focused'] },
    'tabs.group': {
      description:
        'Put tabs into a group. Pass groupId to add to an existing group, otherwise a new group is created (in windowId if given). Optionally set title/color/collapsed. Pinned tabs cannot be grouped: unpin them first with firefox_tabs_update.',
    },
    'tabs.discard': {
      description:
        'Unload tabs from memory while keeping them in the tab strip; a discarded tab reloads when the user switches to it. Returns the discarded tabs, and in failed each tab Firefox would not discard (such as the active tab, or one already discarded) with the reason.',
    },
    'tabs.navigate': {
      description: `${NAVIGATE_WITHOUT_DEBUGGER} Fails when the tab has no page to go back or forward to. Firefox refuses about:, file: and javascript: URLs.`,
    },
    'tabs.create': {
      description:
        'Open a new tab, optionally at a URL and in a given window. Waits for the page to finish loading. Firefox refuses about:, file: and javascript: URLs.',
    },
    'history.search': {
      description:
        'Search browsing history by words in page titles and URLs; empty text matches every page. Times are milliseconds since the epoch. startTime defaults to 24 hours ago, so pass it to look further back. Returns one entry per URL, most recent first: id, url, title, lastVisitTime, visitCount.',
    },
    'history.getVisits': {
      description:
        'List every recorded visit to a URL: visitTime (milliseconds since the epoch), transition (such as link, typed or reload) and referringVisitId. Pass the exact url from firefox_history_search.',
    },
    'sessions.getRecentlyClosed': {
      description:
        'List recently closed tabs and windows, newest first. Each entry has lastModified (milliseconds since the epoch) and either a tab or a window with its tabs. Pass a sessionId to firefox_sessions_restore to reopen it.',
    },
    'sessions.restore': {
      description:
        'Reopen a tab or window by sessionId from firefox_sessions_get_recently_closed. A closed tab comes back with its back and forward history. Without sessionId, reopens the most recently closed tab or window. Returns the restored tab or window with its new ids; its url may still read about:blank until the page has loaded.',
    },
    'bookmarks.getChildren': {
      description:
        'List the bookmarks and folders directly inside a folder. Folder "root________" is the root; its children are the bookmarks menu ("menu________"), the bookmarks toolbar ("toolbar_____"), other bookmarks ("unfiled_____") and mobile bookmarks ("mobile______").',
    },
    'downloads.download': {
      params: { conflictAction: z.enum(['uniquify', 'overwrite']).optional() },
    },
    'notifications.create': {
      unsupportedParams: ['contextMessage', 'requireInteraction', 'silent'],
    },
  },
};

const snakeCase = (method: string) => method.replace('.', '_').replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
export const browserToolName = (browser: Browser, method: Method) => `${browser}_${snakeCase(method)}`;

const TOOL_NAME = /\b[a-z]+(?:_[a-z]+)+\b/g;

function namedAfter(browser: Browser, text: string): string {
  const renamed = new Map(browserApis[browser].map((method) => [browserToolName('chrome', method), browserToolName(browser, method)]));
  return text.replace(TOOL_NAME, (name) => renamed.get(name) ?? name);
}

export function browserTool(browser: Browser, method: Method) {
  const def = toolDefinitions[method];
  const variant = (browserVariants[browser] as Partial<Record<Method, BrowserVariant>> | undefined)?.[method];
  const unsupported = new Set(variant?.unsupportedParams ?? []);
  const shape: Record<string, z.ZodType> = { ...def.params.shape, ...variant?.params };
  const params: Record<string, z.ZodType> = Object.fromEntries(Object.entries(shape).filter(([name]) => !unsupported.has(name)));
  return { description: variant?.description ?? namedAfter(browser, def.description), params };
}
