import type { Page } from 'playwright';
import { sleep } from '../harness.ts';

export const POPOVER = 'agent-browser-bridge-ask';
const ARMED_AFTER_MS = 500;
const MAX_TAB_STOPS = 50;
const TAB_STOPS_TO: Record<PopoverButton, number> = { cancel: 0, confirm: 1 };

export type PopoverButton = 'cancel' | 'confirm';

const focusedElement = (page: Page) => page.evaluate<string>('document.activeElement ? document.activeElement.localName : ""');

async function focusPopover(page: Page) {
  for (let stops = 0; stops < MAX_TAB_STOPS; stops++) {
    await page.keyboard.press('Tab');
    if ((await focusedElement(page)) === POPOVER) return;
  }
  throw new Error(`The keyboard did not reach the question in ${MAX_TAB_STOPS} tab stops.`);
}

export async function answerWithKeyboard(page: Page, button: PopoverButton) {
  await page.locator(POPOVER).waitFor({ state: 'attached' });
  await sleep(ARMED_AFTER_MS);
  await page.bringToFront();
  await focusPopover(page);
  for (let stops = 0; stops < TAB_STOPS_TO[button]; stops++) await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
}
