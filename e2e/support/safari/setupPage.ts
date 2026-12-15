import { chromium } from 'playwright';
import { LOCAL_ONLY } from '../harness.ts';
import { openServedSetupPage, type ServedSetupPage, type ServedSetupPageOptions } from '../servedSetupPage.ts';

export type SafariSetupPage = ServedSetupPage;
export type SafariSetupPageOptions = Omit<ServedSetupPageOptions, 'launch'>;

export function openSetupPageAsSafari(options: SafariSetupPageOptions): Promise<SafariSetupPage> {
  return openServedSetupPage({ ...options, launch: () => chromium.launch({ channel: 'chromium', headless: true, args: [LOCAL_ONLY] }) });
}
