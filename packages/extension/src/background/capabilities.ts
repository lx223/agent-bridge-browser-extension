import {
  askMethods,
  browserApis,
  chatMethods,
  FIRST_REVISION,
  methodRevision,
  SET_INSTANCE_NAME_METHOD,
  type Browser,
  type Capabilities,
} from '@agent-browser-bridge/protocol';

export const optionalApis = ['readingList', 'bookmarks', 'downloads', 'topSites', 'search', 'notifications'] as const;
export type OptionalApi = (typeof optionalApis)[number];

export type AvailableApis = Partial<Record<OptionalApi | 'sidePanel', unknown>>;

const namespaceOf = (method: string) => method.slice(0, method.indexOf('.'));

export function declaredCapabilities(browser: Browser, available: AvailableApis): Capabilities {
  const absent = new Set<string>(optionalApis.filter((name) => !available[name]));
  const tools = browserApis[browser].filter((method) => !absent.has(namespaceOf(method)));
  const internal = [SET_INSTANCE_NAME_METHOD, ...askMethods, ...(available.sidePanel ? chatMethods : [])];
  return Object.fromEntries([
    ...tools.map((method) => [method, methodRevision(method)] as const),
    ...internal.map((method) => [method, FIRST_REVISION] as const),
  ]);
}
