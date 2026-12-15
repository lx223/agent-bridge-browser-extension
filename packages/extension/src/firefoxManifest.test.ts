import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { browserApis } from '@agent-browser-bridge/protocol';
import {
  CHROME_ONLY_MANIFEST_KEYS,
  FIREFOX_ADDON_ID,
  FIREFOX_MIN_VERSION,
  FIREFOX_UNSUPPORTED_PERMISSIONS,
  firefoxManifest,
} from './firefoxManifest.ts';

interface SupportStatement {
  version_added: string | boolean | null;
  version_removed?: string | boolean | null;
}

interface CompatNode {
  __compat?: { support: { firefox?: SupportStatement | SupportStatement[] } };
  [member: string]: unknown;
}

const compatData = createRequire(import.meta.url)('@mdn/browser-compat-data') as { webextensions: { manifest: CompatNode } };

function firefoxVersionAdded(path: string[]): number | undefined {
  let node: CompatNode | undefined = compatData.webextensions.manifest;
  for (const key of path) node = node?.[key] as CompatNode | undefined;
  const listed = node?.__compat?.support.firefox;
  const statement = Array.isArray(listed) ? listed[0] : listed;
  if (!statement || typeof statement.version_added !== 'string' || statement.version_removed) return undefined;
  return Number(statement.version_added.replace(/^≤/, ''));
}

const chromeManifest = () => JSON.parse(readFileSync(new URL('../public/manifest.json', import.meta.url), 'utf-8'));
const minimumVersion = Number(FIREFOX_MIN_VERSION);

describe('firefoxManifest', () => {
  it('runs the background service worker as an event page, which is all Firefox supports', () => {
    const firefox = firefoxManifest(chromeManifest());

    expect(firefox.background).toEqual({ scripts: ['background.js'] });
    expect(firefoxVersionAdded(['background', 'service_worker'])).toBeUndefined();
    expect(firefoxVersionAdded(['background', 'scripts'])).toBeLessThanOrEqual(minimumVersion);
  });

  it('keeps a module background script a module', () => {
    const firefox = firefoxManifest({ background: { service_worker: 'background.js', type: 'module' } });

    expect(firefox.background).toEqual({ scripts: ['background.js'], type: 'module' });
    expect(firefoxVersionAdded(['background', 'type'])).toBeLessThanOrEqual(minimumVersion);
  });

  it('asks only for permissions Firefox has, plus scripting for questions shown in pages', () => {
    const chrome = chromeManifest();

    const firefox = firefoxManifest(chrome);

    expect(firefox.permissions).toEqual([
      ...chrome.permissions.filter((permission: string) => !['debugger', 'readingList', 'sidePanel'].includes(permission)),
      'scripting',
    ]);
    expect(firefox.host_permissions).toEqual(['<all_urls>']);
  });

  it.each(firefoxManifest(chromeManifest()).permissions)('requests %s, which Firefox supports from its minimum version', (permission) => {
    expect(firefoxVersionAdded(['permissions', permission])).toBeLessThanOrEqual(minimumVersion);
  });

  it.each(FIREFOX_UNSUPPORTED_PERMISSIONS)('leaves out %s, which Firefox still does not support', (permission) => {
    expect(chromeManifest().permissions).toContain(permission);
    expect(firefoxVersionAdded(['permissions', permission])).toBeUndefined();
  });

  it('adds scripting once', () => {
    const firefox = firefoxManifest({ background: { service_worker: 'background.js' }, permissions: ['tabs', 'scripting'] });

    expect(firefox.permissions).toEqual(['tabs', 'scripting']);
  });

  it('asks for scripting and host access even when the Chrome manifest has no permissions', () => {
    const firefox = firefoxManifest({ background: { service_worker: 'background.js' } });

    expect(firefox.permissions).toEqual(['scripting']);
    expect(firefox.host_permissions).toEqual(['<all_urls>']);
  });

  it('requests a permission for every API namespace its tools call', () => {
    const withoutPermission = ['windows', 'plan'];
    const namespaces = [...new Set(browserApis.firefox.map((method) => method.split('.')[0]!))];

    const { permissions } = firefoxManifest(chromeManifest());

    expect(permissions).toEqual(expect.arrayContaining(namespaces.filter((namespace) => !withoutPermission.includes(namespace))));
  });

  it('drops the keys only Chrome understands and keeps everything else', () => {
    const chrome = chromeManifest();

    const firefox = firefoxManifest(chrome);

    for (const key of CHROME_ONLY_MANIFEST_KEYS) {
      expect(chrome).toHaveProperty(key);
      expect(firefox).not.toHaveProperty(key);
    }
    const { background, permissions, host_permissions, content_security_policy, browser_specific_settings, ...shared } = firefox;
    const expected = Object.fromEntries(
      Object.entries(chrome).filter(([key]) => !['background', 'permissions', ...CHROME_ONLY_MANIFEST_KEYS].includes(key)),
    );
    expect(shared).toEqual(expected);
  });

  it.each(Object.keys(firefoxManifest(chromeManifest())))('uses the manifest key %s, which Firefox supports from its minimum version', (key) => {
    expect(firefoxVersionAdded([key])).toBeLessThanOrEqual(minimumVersion);
  });

  it('stops Firefox upgrading the local bridge connection to a secure one it cannot make', () => {
    const firefox = firefoxManifest(chromeManifest());

    expect(firefox.content_security_policy).toEqual({ extension_pages: "script-src 'self'" });
    expect(firefox.content_security_policy.extension_pages).not.toContain('upgrade-insecure-requests');
  });

  it('identifies the add-on and declares what data it handles', () => {
    const { gecko } = firefoxManifest(chromeManifest()).browser_specific_settings;

    expect(gecko.id).toBe(FIREFOX_ADDON_ID);
    expect(gecko.id).toMatch(/^[a-z0-9-._]+@[a-z0-9-._]+$/i);
    expect(gecko.strict_min_version).toBe(FIREFOX_MIN_VERSION);
    expect(gecko.data_collection_permissions.required).toEqual(['browsingActivity', 'bookmarksInfo']);
    expect(firefoxVersionAdded(['browser_specific_settings', 'gecko', 'data_collection_permissions'])).toBeLessThanOrEqual(minimumVersion);
  });

  it('leaves the Chrome manifest untouched', () => {
    const chrome = chromeManifest();
    const before = structuredClone(chrome);

    firefoxManifest(chrome);

    expect(chrome).toEqual(before);
  });
});
