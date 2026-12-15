import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { firefox, type BrowserContext } from 'playwright';
import { extensionOrigin } from '@agent-browser-bridge/protocol';
import { FIREFOX_ADDON_ID } from '../../../packages/extension/src/firefoxManifest.ts';
import { freePort, removeProfile } from '../harness.ts';
import { installTemporaryAddon } from './remoteDebugging.ts';

export const LOCAL_ONLY_PROXY = { server: 'http://127.0.0.1:9', bypass: '127.0.0.1' };

export interface FirefoxProfile {
  context: BrowserContext;
  origin: string;
  downloads: string;
  close(): Promise<void>;
}

type Preferences = Record<string, string | number | boolean>;

export function downloadPreferences(folder: string): Preferences {
  return { 'browser.download.folderList': 2, 'browser.download.dir': folder, 'browser.download.useDownloadDir': true };
}

export function remoteInstallPreferences(extensionUuid: string): Preferences {
  return {
    'devtools.debugger.remote-enabled': true,
    'devtools.debugger.prompt-connection': false,
    'devtools.chrome.enabled': true,
    'xpinstall.signatures.required': false,
    'extensions.webextensions.uuids': JSON.stringify({ [FIREFOX_ADDON_ID]: extensionUuid }),
  };
}

export async function launchFirefoxWithExtension(extensionDir: string): Promise<FirefoxProfile> {
  const profile = mkdtempSync(join(tmpdir(), 'agent-browser-bridge-e2e-firefox-'));
  const extensionUuid = randomUUID();
  const debuggerPort = await freePort();
  let context: BrowserContext | undefined;
  const close = async () => {
    await context?.close().catch(() => {});
    removeProfile(profile);
  };

  try {
    context = await firefox.launchPersistentContext(profile, {
      headless: true,
      proxy: LOCAL_ONLY_PROXY,
      args: ['-start-debugger-server', String(debuggerPort)],
      firefoxUserPrefs: { ...remoteInstallPreferences(extensionUuid), ...downloadPreferences(join(profile, 'downloads')) },
    });
    const installedId = await installTemporaryAddon(debuggerPort, extensionDir);
    if (installedId !== FIREFOX_ADDON_ID) throw new Error(`Firefox installed ${installedId}, not ${FIREFOX_ADDON_ID}.`);
    return { context, origin: extensionOrigin('firefox', extensionUuid), downloads: join(profile, 'downloads'), close };
  } catch (error) {
    await close();
    throw error;
  }
}
