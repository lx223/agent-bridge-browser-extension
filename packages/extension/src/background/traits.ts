import type { Browser } from '@agent-browser-bridge/protocol';

export interface BrowserTraits {
  keepAwakeWithApiCalls: boolean;
  usageAnalytics: boolean;
  unsupportedNotificationOptions: readonly string[];
}

export const browserTraits: Record<Browser, BrowserTraits> = {
  chrome: { keepAwakeWithApiCalls: false, usageAnalytics: true, unsupportedNotificationOptions: [] },
  safari: { keepAwakeWithApiCalls: false, usageAnalytics: true, unsupportedNotificationOptions: [] },
  firefox: {
    keepAwakeWithApiCalls: true,
    usageAnalytics: false,
    unsupportedNotificationOptions: ['contextMessage', 'requireInteraction', 'silent'],
  },
};

export function notificationOptions<T extends object>(browser: Browser, options: T): T {
  const unsupported = browserTraits[browser].unsupportedNotificationOptions;
  return Object.fromEntries(Object.entries(options).filter(([name]) => !unsupported.includes(name))) as T;
}

export function usageAnalyticsKey(browser: Browser, key: string | undefined): string | undefined {
  return browserTraits[browser].usageAnalytics ? key || undefined : undefined;
}

export function keepAwake(browser: Browser, runtime: { getPlatformInfo(): Promise<unknown> }): (() => void) | undefined {
  if (!browserTraits[browser].keepAwakeWithApiCalls) return undefined;
  return () => {
    try {
      void runtime.getPlatformInfo().catch(() => undefined);
    } catch {
      return;
    }
  };
}
