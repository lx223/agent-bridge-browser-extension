import { readFileSync } from 'node:fs';
import { browsers } from '@agent-browser-bridge/protocol';
import { describe, expect, it } from 'vitest';
import { showContentFor } from './browserContent.ts';

const page = () => [
  { dataset: { browser: 'chrome' }, hidden: false },
  { dataset: { browser: 'safari' }, hidden: true },
  { dataset: { browser: 'firefox' }, hidden: true },
];

describe('showContentFor', () => {
  it('keeps the Chrome wording in Chrome', () => {
    const elements = page();
    showContentFor('chrome', elements);
    expect(elements.map((element) => element.hidden)).toEqual([false, true, true]);
  });

  it('swaps to the Safari wording in Safari', () => {
    const elements = page();
    showContentFor('safari', elements);
    expect(elements.map((element) => element.hidden)).toEqual([true, false, true]);
  });

  it('swaps to the Firefox wording in Firefox', () => {
    const elements = page();
    showContentFor('firefox', elements);
    expect(elements.map((element) => element.hidden)).toEqual([true, true, false]);
  });
});

describe('the setup page', () => {
  const html = readFileSync(new URL('../welcome/index.html', import.meta.url), 'utf-8');
  const blocks = [...html.matchAll(/<(\w+)([^>]*\sdata-browser="([^"]+)"[^>]*)>/g)].map(([, tag, attributes, browser]) => ({
    tag: tag!,
    browser: browser!,
    place: /class="([^"]+)"/.exec(attributes!)?.[1] ?? '',
    hidden: /\shidden(\s|$)/.test(attributes!),
  }));
  const places = [...new Set(blocks.map((block) => block.place))];

  it('has browser-specific wording in three places', () => {
    expect(places).toEqual(['lede', 'step-body', 'hint']);
  });

  it.each(browsers)('has wording for %s in every browser-specific place', (browser) => {
    expect(blocks.filter((block) => block.browser === browser).map((block) => block.place)).toEqual(places);
  });

  it('names only known browsers', () => {
    expect(blocks.filter((block) => !(browsers as readonly string[]).includes(block.browser))).toEqual([]);
  });

  it('shows only the Chrome wording until the page knows its browser', () => {
    expect(blocks.filter((block) => !block.hidden).map((block) => block.browser)).toEqual(['chrome', 'chrome', 'chrome']);
  });

  it('copies each example prompt from an element that exists', () => {
    const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
    const copied = [...html.matchAll(/data-copy="([^"]+)"/g)].map((match) => match[1]!);

    expect(copied.filter((id) => !ids.has(id))).toEqual([]);
    expect(new Set(copied).size).toBe(copied.length);
  });

  it('names each browser’s own undo tool', () => {
    expect(html).toContain('<code>chrome_plan_apply</code>');
    expect(html).toContain('<code>firefox_plan_apply</code>');
    expect(html).not.toContain('safari_plan_apply');
  });
});
