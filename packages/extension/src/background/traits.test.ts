import { describe, expect, it, vi } from 'vitest';
import { browsers } from '@agent-browser-bridge/protocol';
import { browserTraits, keepAwake, notificationOptions, usageAnalyticsKey } from './traits.ts';

describe('browserTraits', () => {
  it('answers every question for every browser', () => {
    expect(Object.keys(browserTraits).sort()).toEqual([...browsers].sort());
    const questions = Object.keys(browserTraits.chrome).sort();
    for (const browser of browsers) expect(Object.keys(browserTraits[browser]).sort(), browser).toEqual(questions);
  });

  it('leaves Chrome and Safari as they were', () => {
    for (const browser of ['chrome', 'safari'] as const) {
      expect(browserTraits[browser]).toEqual({ keepAwakeWithApiCalls: false, usageAnalytics: true, unsupportedNotificationOptions: [] });
    }
  });

  it('sends no usage analytics from Firefox, whose manifest declares none', () => {
    expect(browserTraits.firefox.usageAnalytics).toBe(false);
  });
});

describe('notificationOptions', () => {
  const options = { type: 'basic', title: 'Done', message: 'All sorted', contextMessage: 'example.com', requireInteraction: true, silent: false };

  it('passes every option through in Chrome', () => {
    expect(notificationOptions('chrome', options)).toEqual(options);
  });

  it('drops the options Firefox rejects, which would otherwise fail the whole notification', () => {
    expect(notificationOptions('firefox', options)).toEqual({ type: 'basic', title: 'Done', message: 'All sorted' });
  });

  it('does not change the options it was given', () => {
    const given = { ...options };
    notificationOptions('firefox', given);
    expect(given).toEqual(options);
  });
});

describe('usageAnalyticsKey', () => {
  it('uses the build’s analytics key in Chrome and Safari', () => {
    expect(usageAnalyticsKey('chrome', 'phc_key')).toBe('phc_key');
    expect(usageAnalyticsKey('safari', 'phc_key')).toBe('phc_key');
  });

  it('has no key in Firefox, so nothing is collected and the setup page offers no setting for it', () => {
    expect(usageAnalyticsKey('firefox', 'phc_key')).toBeUndefined();
  });

  it.each(browsers)('has no key in %s when the build has none', (browser) => {
    expect(usageAnalyticsKey(browser, undefined)).toBeUndefined();
    expect(usageAnalyticsKey(browser, '')).toBeUndefined();
  });
});

describe('keepAwake', () => {
  it('is not needed where an open socket keeps the background running', () => {
    const runtime = { getPlatformInfo: vi.fn(async () => ({})) };
    expect(keepAwake('chrome', runtime)).toBeUndefined();
    expect(keepAwake('safari', runtime)).toBeUndefined();
    expect(runtime.getPlatformInfo).not.toHaveBeenCalled();
  });

  it('calls an extension API in Firefox, which suspends a background page that makes none for 30 seconds', () => {
    const runtime = { getPlatformInfo: vi.fn(async () => ({})) };
    const stayAwake = keepAwake('firefox', runtime)!;
    stayAwake();
    stayAwake();
    expect(runtime.getPlatformInfo).toHaveBeenCalledTimes(2);
  });

  it('survives the API call failing or throwing', async () => {
    const rejecting = keepAwake('firefox', { getPlatformInfo: () => Promise.reject(new Error('context gone')) })!;
    const throwing = keepAwake('firefox', {
      getPlatformInfo: () => {
        throw new Error('no runtime');
      },
    })!;
    expect(() => rejecting()).not.toThrow();
    expect(() => throwing()).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});
