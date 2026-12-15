import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  browserApis,
  browserLabels,
  browserOfExtensionUrl,
  browsers,
  browserSupports,
  browserTool,
  browserToolName,
  extensionOrigin,
  extensionSchemes,
  isBrowser,
  listOf,
  methods,
  STATUS_TOOL,
  toolDefinitions,
  type Browser,
  type Method,
} from './index.ts';

const toolsOf = (browser: Browser) => browserApis[browser].map((method) => browserToolName(browser, method));
const everyTool = browsers.flatMap((browser) => browserApis[browser].map((method) => [browser, method] as [Browser, Method]));
const textOf = (browser: Browser, method: Method) => {
  const { description, params } = browserTool(browser, method);
  return `${description} ${JSON.stringify(z.toJSONSchema(z.object(params)))}`;
};
const TOOL_MENTION = new RegExp(`\\b(?:${browsers.join('|')})_[a-z]+(?:_[a-z]+)*`, 'g');

describe('browser namespaces', () => {
  it('prefixes every tool with its browser', () => {
    expect(browserToolName('chrome', 'tabs.list')).toBe('chrome_tabs_list');
    expect(browserToolName('safari', 'tabs.list')).toBe('safari_tabs_list');
    expect(browserToolName('firefox', 'tabs.list')).toBe('firefox_tabs_list');
    expect(browserToolName('chrome', 'cdp.send')).toBe('chrome_cdp_send');
    expect(browserToolName('firefox', 'sessions.getRecentlyClosed')).toBe('firefox_sessions_get_recently_closed');
  });

  it('keeps tool names unique across browsers', () => {
    const names = [STATUS_TOOL, ...browsers.flatMap(toolsOf)];
    expect(new Set(names).size).toBe(names.length);
  });

  it('lists each method once per browser, in the order Chrome has them', () => {
    for (const browser of browsers) {
      const offered: readonly Method[] = browserApis[browser];
      expect(new Set(offered).size, browser).toBe(offered.length);
      expect(offered, browser).toEqual(methods.filter((method) => offered.includes(method)));
    }
  });

  it('labels every browser', () => {
    expect(browsers).toEqual(['chrome', 'safari', 'firefox']);
    expect(browserLabels).toEqual({ chrome: 'Chrome', safari: 'Safari', firefox: 'Firefox' });
  });

  it('gives Chrome every tool and Safari neither tab groups, history, sessions nor page control', () => {
    expect(browserApis.chrome).toEqual(methods);
    for (const method of browserApis.safari) {
      expect(method).not.toMatch(/^(page|cdp|plan|tabGroups|history|sessions|readingList|bookmarks|downloads|topSites|search|notifications)\./);
      expect(['tabs.group', 'tabs.ungroup']).not.toContain(method);
    }
  });

  it('gives Firefox everything but page control, the Reading List and synced devices', () => {
    const missing = methods.filter((method) => !browserSupports('firefox', method));
    expect(missing.filter((method) => !/^(page|cdp|readingList)\./.test(method))).toEqual(['sessions.getDevices']);
    expect(browserApis.firefox.filter((method) => /^(page|cdp|readingList)\./.test(method))).toEqual([]);
    for (const method of ['tabs.group', 'tabGroups.move', 'plan.apply', 'plan.undo', 'history.search', 'sessions.restore', 'bookmarks.create', 'downloads.download', 'search.query', 'notifications.create'] as const) {
      expect(browserSupports('firefox', method), method).toBe(true);
    }
  });

  it('knows which methods a browser supports', () => {
    expect(browserSupports('chrome', 'page.snapshot')).toBe(true);
    expect(browserSupports('firefox', 'page.snapshot')).toBe(false);
    expect(browserSupports('safari', 'tabs.group')).toBe(false);
    expect(browserSupports('firefox', 'no.such')).toBe(false);
    expect(isBrowser('firefox')).toBe(true);
    expect(isBrowser('opera')).toBe(false);
    expect(isBrowser('toString')).toBe(false);
  });
});

describe('browser tools', () => {
  it('gives Chrome the shared definitions and leaves out params Safari does not support', () => {
    expect(browserTool('chrome', 'tabs.update')).toEqual({
      description: toolDefinitions['tabs.update'].description,
      params: toolDefinitions['tabs.update'].params.shape,
    });
    expect(Object.keys(browserTool('safari', 'tabs.update').params)).toEqual(['tabId', 'active', 'pinned', 'muted']);
    expect(Object.keys(browserTool('safari', 'windows.update').params)).toEqual(['windowId', 'focused', 'state', 'left', 'top', 'width', 'height']);
    expect(Object.keys(browserTool('safari', 'tabs.list').params)).not.toContain('groupId');
    expect(Object.keys(browserTool('safari', 'tabs.list').params)).not.toContain('discarded');
    expect(browserTool('safari', 'tabs.duplicate')).toEqual(browserTool('chrome', 'tabs.duplicate'));
  });

  it('gives Chrome every definition unchanged', () => {
    for (const method of methods) {
      expect(browserTool('chrome', method), method).toEqual({ description: toolDefinitions[method].description, params: toolDefinitions[method].params.shape });
    }
  });

  it('leaves out the params Firefox rejects', () => {
    expect(Object.keys(browserTool('firefox', 'windows.create').params)).toEqual(['url', 'tabId', 'state', 'incognito', 'left', 'top', 'width', 'height']);
    expect(Object.keys(browserTool('firefox', 'notifications.create').params)).toEqual(['title', 'message']);
    expect(Object.keys(browserTool('firefox', 'tabs.update').params)).toEqual(Object.keys(browserTool('chrome', 'tabs.update').params));
    expect(Object.keys(browserTool('firefox', 'tabs.list').params)).toEqual(Object.keys(browserTool('chrome', 'tabs.list').params));
  });

  it('narrows the download conflict action to what Firefox implements', () => {
    const firefox = z.object(browserTool('firefox', 'downloads.download').params);
    const chrome = z.object(browserTool('chrome', 'downloads.download').params);
    expect(Object.keys(firefox.shape)).toEqual(Object.keys(chrome.shape));
    expect(chrome.parse({ url: 'https://a.test/f', conflictAction: 'prompt' })).toMatchObject({ conflictAction: 'prompt' });
    expect(() => firefox.parse({ url: 'https://a.test/f', conflictAction: 'prompt' })).toThrow();
    expect(firefox.parse({ url: 'https://a.test/f', conflictAction: 'overwrite' })).toMatchObject({ conflictAction: 'overwrite' });
  });

  it("names a browser's own tools in the descriptions it shares with Chrome", () => {
    expect(toolDefinitions['plan.apply'].description).toContain('chrome_plan_undo');
    expect(browserTool('firefox', 'plan.apply').description).toBe(toolDefinitions['plan.apply'].description.replace('chrome_plan_undo', 'firefox_plan_undo'));
    expect(browserTool('firefox', 'windows.remove').description).toContain('firefox_sessions_restore');
    expect(browserTool('firefox', 'search.query').description).toContain('firefox_tabs_list {active: true}');
  });

  it.each(everyTool)('%s %s mentions only tools that browser has', (browser, method) => {
    const mentioned = textOf(browser, method).match(TOOL_MENTION) ?? [];
    expect(mentioned.filter((name) => !toolsOf(browser).includes(name))).toEqual([]);
  });

  it.each(everyTool.filter(([browser]) => browser !== 'chrome'))('%s %s does not describe another browser', (browser, method) => {
    const others = browsers.filter((other) => other !== browser).map((other) => browserLabels[other]);
    const { description } = browserTool(browser, method);
    for (const other of others) expect(description).not.toMatch(new RegExp(`\\b${other}\\b`));
  });

  it('describes what differs in Firefox', () => {
    expect(browserTool('firefox', 'sessions.getRecentlyClosed').description).toContain('lastModified (milliseconds since the epoch)');
    expect(toolDefinitions['sessions.getRecentlyClosed'].description).toContain('lastModified (seconds since the epoch)');
    expect(browserTool('firefox', 'bookmarks.getChildren').description).toContain('"root________"');
    expect(browserTool('firefox', 'history.search').description).not.toContain('typedCount');
    expect(browserTool('firefox', 'history.getVisits').description).not.toContain('isLocal');
    expect(browserTool('firefox', 'tabs.navigate').description).not.toContain('debugger');
    expect(browserTool('safari', 'tabs.navigate').description).not.toContain('debugger');
  });
});

describe('extension origins', () => {
  it('has a scheme for every browser', () => {
    expect(Object.keys(extensionSchemes)).toEqual(browsers);
    expect(new Set(Object.values(extensionSchemes)).size).toBe(browsers.length);
    for (const scheme of Object.values(extensionSchemes)) expect(scheme).toMatch(/^[a-z-]+:$/);
  });

  it('builds the origin an extension connects from', () => {
    expect(extensionOrigin('chrome', 'abcdefghijklmnop')).toBe('chrome-extension://abcdefghijklmnop');
    expect(extensionOrigin('safari')).toBe('safari-web-extension://');
    expect(extensionOrigin('firefox', '1b2c3d4e-0000-4000-8000-123456789abc')).toBe('moz-extension://1b2c3d4e-0000-4000-8000-123456789abc');
  });

  it('recognises a browser by its extension URL', () => {
    expect(browserOfExtensionUrl('chrome-extension://abcdefghijklmnop/')).toBe('chrome');
    expect(browserOfExtensionUrl('safari-web-extension://1234-ABCD/')).toBe('safari');
    expect(browserOfExtensionUrl('moz-extension://1b2c3d4e-0000-4000-8000-123456789abc/src/welcome/index.html')).toBe('firefox');
  });

  it('does not take a website for an extension', () => {
    expect(browserOfExtensionUrl('https://moz-extension.example.com/')).toBeUndefined();
    expect(browserOfExtensionUrl('moz-extension:evil')).toBeUndefined();
    expect(browserOfExtensionUrl('')).toBeUndefined();
  });
});

describe('listOf', () => {
  it('joins names the way a sentence lists them', () => {
    expect(listOf([])).toBe('');
    expect(listOf(['Chrome'])).toBe('Chrome');
    expect(listOf(['Chrome', 'Safari'])).toBe('Chrome and Safari');
    expect(listOf(['Chrome', 'Safari', 'Firefox'])).toBe('Chrome, Safari and Firefox');
    expect(listOf(['Chrome', 'Safari', 'Firefox'], 'or')).toBe('Chrome, Safari or Firefox');
  });
});
