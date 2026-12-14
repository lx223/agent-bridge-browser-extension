import { describe, expect, it } from 'vitest';
import {
  browserApis,
  capabilityGap,
  FIRST_REVISION,
  helloMessage,
  isBrowser,
  isToolMethod,
  methodRevision,
  methods,
  missingTools,
  PROTOCOL_VERSION,
  toolDefinitions,
  type Capabilities,
  type Revisioned,
} from './index.ts';

const everything = (): Capabilities => Object.fromEntries(methods.map((method) => [method, methodRevision(method)]));
const hello = (extra: Record<string, unknown>) => ({ type: 'hello', protocolVersion: PROTOCOL_VERSION, extensionVersion: '1.0.0', userAgent: 'test', ...extra });

describe('tool revisions', () => {
  it('start at the first revision', () => {
    for (const method of methods) expect(methodRevision(method)).toBeGreaterThanOrEqual(FIRST_REVISION);
  });

  it('only mark optional params without a default as added later', () => {
    for (const method of methods) {
      const definition: Revisioned & { params: (typeof toolDefinitions)[typeof method]['params'] } = toolDefinitions[method];
      const shape: Record<string, { safeParse: (value: unknown) => { success: boolean; data?: unknown } }> = definition.params.shape;
      for (const [name, since] of Object.entries(definition.paramsSince ?? {})) {
        expect(since, `${method}.${name}`).toBeGreaterThan(FIRST_REVISION);
        expect(since, `${method}.${name}`).toBeLessThanOrEqual(methodRevision(method));
        expect(shape[name]?.safeParse(undefined), `${method}.${name}`).toEqual({ success: true, data: undefined });
      }
    }
  });

  it('tell tool methods and browsers from other names', () => {
    expect(isToolMethod('tabs.list')).toBe(true);
    expect(isToolMethod('chat.send')).toBe(false);
    expect(isToolMethod('toString')).toBe(false);
    expect(isBrowser('safari')).toBe(true);
    expect(isBrowser('firefox')).toBe(false);
  });
});

describe('capabilityGap', () => {
  const filtered: Revisioned = { revision: 3, paramsSince: { since: 2, order: 3 } };

  it('finds nothing missing when the method is declared at the current revision', () => {
    expect(capabilityGap(everything(), 'tabs.list', { pinned: true })).toBeUndefined();
    expect(capabilityGap({ 'tabs.list': 3 }, 'tabs.list', { since: 1, order: 'asc' }, filtered)).toBeUndefined();
  });

  it('reports a method the extension did not declare', () => {
    const { 'readingList.query': _omitted, ...rest } = everything();
    expect(capabilityGap(rest, 'readingList.query', {})).toEqual({ kind: 'method' });
  });

  it('reports only the params that are newer than the declared revision and were passed', () => {
    expect(capabilityGap({ 'tabs.list': 1 }, 'tabs.list', { since: 1, order: 'asc', pinned: true }, filtered)).toEqual({ kind: 'params', params: ['since', 'order'] });
    expect(capabilityGap({ 'tabs.list': 2 }, 'tabs.list', { since: 1, order: 'asc' }, filtered)).toEqual({ kind: 'params', params: ['order'] });
    expect(capabilityGap({ 'tabs.list': 1 }, 'tabs.list', { pinned: true, since: undefined }, filtered)).toBeUndefined();
    expect(capabilityGap({ 'tabs.list': 1 }, 'tabs.list', undefined, filtered)).toBeUndefined();
  });

  it('accepts a revision newer than this side knows', () => {
    expect(capabilityGap({ 'tabs.list': 9 }, 'tabs.list', { since: 1, order: 'asc' }, filtered)).toBeUndefined();
  });

  it('treats an extension that declares nothing as the first revision of every method', () => {
    expect(capabilityGap(undefined, 'tabs.list', { pinned: true }, filtered)).toBeUndefined();
    expect(capabilityGap(undefined, 'tabs.list', { since: 1 }, filtered)).toEqual({ kind: 'params', params: ['since'] });
    expect(capabilityGap(undefined, 'readingList.query', {})).toBeUndefined();
  });
});

describe('missingTools', () => {
  it('names the tools of a browser that the extension did not declare', () => {
    const { 'readingList.query': _query, 'topSites.get': _topSites, ...rest } = everything();
    expect(missingTools('chrome', rest)).toEqual(['chrome_reading_list_query', 'chrome_top_sites_get']);
    expect(missingTools('chrome', everything())).toEqual([]);
  });

  it('compares Safari with the Safari tools only', () => {
    const safari = Object.fromEntries(browserApis.safari.map((method) => [method, 1]));
    expect(missingTools('safari', safari)).toEqual([]);
    expect(missingTools('safari', {})).toHaveLength(browserApis.safari.length);
  });

  it('lists nothing for a browser this side does not know', () => {
    expect(missingTools('firefox', {})).toEqual([]);
  });
});

describe('hello capabilities', () => {
  it('keeps a well-formed declaration, including methods this side does not know', () => {
    const declared = { 'tabs.list': 2, 'future.method': 1 };
    expect(helloMessage.parse(hello({ capabilities: declared })).capabilities).toEqual(declared);
  });

  it('is absent for an extension that sends none', () => {
    expect(helloMessage.parse(hello({}))).not.toHaveProperty('capabilities');
  });

  it('drops a malformed declaration without rejecting the hello', () => {
    expect(helloMessage.parse(hello({ capabilities: { 'tabs.list': '2' } })).capabilities).toBeUndefined();
    expect(helloMessage.parse(hello({ capabilities: ['tabs.list'] })).capabilities).toBeUndefined();
  });
});
