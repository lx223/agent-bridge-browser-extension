import { describe, expect, it } from 'vitest';
import { askMethods, browserApis, chatMethods, methods, SET_INSTANCE_NAME_METHOD } from '@agent-browser-bridge/protocol';
import { declaredCapabilities, optionalApis, type AvailableApis } from './capabilities.ts';

const everyApi: AvailableApis = { ...Object.fromEntries(optionalApis.map((name) => [name, {}])), sidePanel: {} };

describe('declaredCapabilities', () => {
  it('declares every tool, the chat, asking and naming in a browser that has every API', () => {
    const declared = declaredCapabilities('chrome', everyApi);
    expect(Object.keys(declared).sort()).toEqual([...methods, ...chatMethods, ...askMethods, SET_INSTANCE_NAME_METHOD].sort());
    expect(new Set(Object.values(declared))).toEqual(new Set([1]));
  });

  it('leaves out the tools of an API the browser does not have', () => {
    const { readingList: _readingList, topSites: _topSites, ...available } = everyApi;
    const declared = declaredCapabilities('chrome', available);
    const absent = methods.filter((method) => !(method in declared));
    expect(absent.sort()).toEqual(methods.filter((method) => method.startsWith('readingList.') || method.startsWith('topSites.')).sort());
    expect(declared).toHaveProperty(['bookmarks.search']);
  });

  it('leaves out the chat where there is no side panel', () => {
    const { sidePanel: _sidePanel, ...available } = everyApi;
    const declared = declaredCapabilities('chrome', available);
    for (const method of chatMethods) expect(declared).not.toHaveProperty([method]);
    for (const method of askMethods) expect(declared).toHaveProperty([method]);
  });

  it('declares only the Safari tools in Safari', () => {
    const declared = declaredCapabilities('safari', {});
    expect(Object.keys(declared).sort()).toEqual([...browserApis.safari, ...askMethods, SET_INSTANCE_NAME_METHOD].sort());
  });
});
