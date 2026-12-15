import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Page } from 'playwright';
import { ASK_USER_TOOL } from '@agent-browser-bridge/protocol';
import { sleep, type Tab } from '../support/harness.ts';
import { answerWithKeyboard, POPOVER } from '../support/firefox/askPopover.ts';
import { startFirefoxHarness, type FirefoxHarness } from '../support/firefox/harness.ts';

interface Answer {
  answer: string;
  tab: { id: number; url: string };
  next: string;
}

let harness: FirefoxHarness;
let opened = 0;

beforeAll(async () => {
  harness = await startFirefoxHarness({ agentName: 'e2e-agent' });
});

afterAll(async () => {
  await harness?.close();
});

async function openPage(): Promise<{ tab: Tab; page: Page }> {
  const tab = await harness.openFixture(`form.html?ask=${++opened}`);
  return { tab, page: await harness.pageOf(tab) };
}

const ask = (args: Record<string, unknown>) => harness.agent.call<Answer>(ASK_USER_TOOL, { browser: 'firefox', ...args });

describe('asking the user in a Firefox page', () => {
  it('shows the question in the tab and returns confirmed when the user chooses the confirm button', async () => {
    const { tab, page } = await openPage();
    const answer = ask({ tabId: tab.id, title: 'Submit the form?', message: 'This sends your name to the fixture.', confirmLabel: 'Submit' });

    await page.locator(POPOVER).waitFor({ state: 'attached' });
    const box = (await page.locator(POPOVER).boundingBox())!;
    const viewport = await page.evaluate<{ width: number; height: number }>('({ width: innerWidth, height: innerHeight })');
    expect(box.width).toBeGreaterThan(200);
    expect(box.height).toBeGreaterThan(80);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    await answerWithKeyboard(page, 'confirm');

    const result = await answer;
    expect(result.answer).toBe('confirmed');
    expect(result.tab).toMatchObject({ id: tab.id, url: tab.url });
    expect(result.next).toMatch(/Go ahead/);
    await page.locator(POPOVER).waitFor({ state: 'detached' });
  });

  it('asks in the active tab when no tabId is given and returns cancelled', async () => {
    const { tab, page } = await openPage();
    const answer = ask({ message: 'Delete the draft?' });

    await answerWithKeyboard(page, 'cancel');

    const result = await answer;
    expect(result.answer).toBe('cancelled');
    expect(result.tab.id).toBe(tab.id);
  });

  it('brings the tab to the front', async () => {
    const { tab } = await openPage();
    const other = await harness.openFixture('second.html');
    expect(other.active).toBe(true);
    const answer = ask({ tabId: tab.id, message: 'Continue here?', timeoutSeconds: 1 });

    await sleep(300);
    const [active] = await harness.agent.call<Tab[]>('firefox_tabs_list', { active: true, windowId: tab.windowId });
    expect(active?.id).toBe(tab.id);
    expect((await answer).answer).toBe('timeout');
  });

  it('returns navigated when the page changes before the user answers', async () => {
    const { tab, page } = await openPage();
    const answer = ask({ tabId: tab.id, message: 'Go ahead?' });

    await page.locator(POPOVER).waitFor({ state: 'attached' });
    await harness.agent.call('firefox_tabs_navigate', { tabId: tab.id, to: harness.fixture('second.html') });

    expect((await answer).answer).toBe('navigated');
  });

  it('keeps the answer away from the page and removes the question when nobody answers in time', async () => {
    const { tab, page } = await openPage();
    const answer = ask({ tabId: tab.id, message: 'Nobody will answer this', timeoutSeconds: 2 });

    await page.locator(POPOVER).waitFor({ state: 'attached' });
    const seenByPage = await page.evaluate(`(() => {
      const host = document.querySelector('${POPOVER}');
      host?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return { shadowRoot: host?.shadowRoot ?? null, state: globalThis.__agentBrowserBridgeAsk ?? null };
    })()`);
    expect(seenByPage).toEqual({ shadowRoot: null, state: null });

    const result = await answer;
    expect(result.answer).toBe('timeout');
    await page.locator(POPOVER).waitFor({ state: 'detached' });
  });

  it('refuses a second question in a tab that is already asking', async () => {
    const { tab, page } = await openPage();
    const first = ask({ tabId: tab.id, message: 'First question' });
    await page.locator(POPOVER).waitFor({ state: 'attached' });

    const second = await harness.agent.raw(ASK_USER_TOOL, { browser: 'firefox', tabId: tab.id, message: 'Second question' });
    expect(second.isError).toBe(true);
    expect(second.text).toMatch(/already showing a question/);

    await answerWithKeyboard(page, 'confirm');
    expect((await first).answer).toBe('confirmed');
  });

  it('cannot ask in a page Firefox keeps extensions out of', async () => {
    const [welcome] = await harness.agent.call<Tab[]>('firefox_tabs_list', { url: `${harness.origin}/*` });
    const result = await harness.agent.raw(ASK_USER_TOOL, { browser: 'firefox', tabId: welcome!.id, message: 'Here?', timeoutSeconds: 2 });
    expect(result.isError).toBe(true);
  });
});
