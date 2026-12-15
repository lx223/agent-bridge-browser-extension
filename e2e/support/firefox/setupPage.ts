import { firefox } from 'playwright';
import { openServedSetupPage, type ServedSetupPage, type ServedSetupPageOptions } from '../servedSetupPage.ts';
import { LOCAL_ONLY_PROXY } from './launch.ts';

export type FirefoxSetupPageOptions = Omit<ServedSetupPageOptions, 'launch'>;

export function openSetupPageInFirefox(options: FirefoxSetupPageOptions): Promise<ServedSetupPage> {
  return openServedSetupPage({ ...options, launch: () => firefox.launch({ headless: true, proxy: LOCAL_ONLY_PROXY }) });
}
