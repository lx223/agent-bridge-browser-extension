import { describe, expect, it } from 'vitest';
import { methods, PROTOCOL_VERSION, type Capabilities, type HelloMessage } from '@agent-browser-bridge/protocol';
import { capabilityProblem, describeBrowser, missingToolMessage, updateNotice } from './outdated.ts';

const hello = (extensionVersion: string, extra: Partial<HelloMessage> = {}): HelloMessage => ({
  type: 'hello',
  protocolVersion: PROTOCOL_VERSION,
  extensionVersion,
  userAgent: 'test',
  browser: 'chrome',
  ...extra,
});

const everything = (): Capabilities => Object.fromEntries(methods.map((method) => [method, 1]));
const without = (...omitted: string[]): Capabilities => Object.fromEntries(Object.entries(everything()).filter(([method]) => !omitted.includes(method)));

describe('missingToolMessage', () => {
  it('names the versions, the tool and how to update Chrome', () => {
    expect(missingToolMessage(hello('0.3.0', { label: 'Chrome' }), 'chrome_tabs_update', '0.5.0')).toBe(
      'The Chrome extension is version 0.3.0, older than this server (0.5.0), and does not have chrome_tabs_update. Ask the user to quit and reopen Chrome, which installs the waiting extension update.',
    );
  });

  it('uses the browser label and leaves out an unknown server version', () => {
    expect(missingToolMessage(hello('0.4.1', { label: 'Edge' }), 'chrome_tabs_wait_for')).toBe(
      'The Edge extension is version 0.4.1 and does not have chrome_tabs_wait_for. Ask the user to quit and reopen Edge, which installs the waiting extension update.',
    );
  });

  it('points Safari users to the Mac App Store', () => {
    expect(missingToolMessage(hello('0.5.0', { browser: 'safari' }), 'safari_tabs_wait_for', '0.6.0')).toMatch(
      /^The Safari extension is version 0\.5\.0, .* Ask the user to update Agent Browser Bridge from the Mac App Store\.$/,
    );
  });
});

describe('updateNotice', () => {
  it('asks for a browser restart when the extension cannot apply updates by itself', () => {
    expect(updateNotice(hello('0.3.0'))).toBe(
      'The Chrome extension is version 0.3.0, which cannot install updates while it is connected to an agent. Tell the user to quit and reopen Chrome to install the latest version.',
    );
  });

  it('stays quiet for extensions that update themselves and for Safari', () => {
    expect(updateNotice(hello('0.4.0'))).toBeUndefined();
    expect(updateNotice(hello('1.0.0'))).toBeUndefined();
    expect(updateNotice(hello('0.3.0', { browser: 'safari' }))).toBeUndefined();
  });
});

describe('capabilityProblem', () => {
  const filtered = { revision: 2, paramsSince: { since: 2 } };

  it('finds no problem with a tool the extension declared', () => {
    expect(capabilityProblem(hello('0.8.0', { capabilities: everything() }), 'chrome_tabs_list', 'tabs.list', {}, '0.9.0')).toBeUndefined();
  });

  it('leaves methods that are not tools alone', () => {
    expect(capabilityProblem(hello('0.8.0', { capabilities: {} }), 'browser_chat_send', 'chat.send', {}, '0.9.0')).toBeUndefined();
  });

  it('says an older extension needs updating for a tool it did not declare', () => {
    expect(capabilityProblem(hello('0.8.0', { label: 'Chrome', capabilities: without('tabs.waitFor') }), 'chrome_tabs_wait_for', 'tabs.waitFor', {}, '0.9.0')).toBe(
      'The Chrome extension is version 0.8.0, older than this server (0.9.0), and does not have chrome_tabs_wait_for. Ask the user to quit and reopen Chrome, which installs the waiting extension update.',
    );
  });

  it('says the browser lacks a tool that an up-to-date extension did not declare', () => {
    const edge = hello('0.9.0', { label: 'Edge', capabilities: without('readingList.query') });
    expect(capabilityProblem(edge, 'chrome_reading_list_query', 'readingList.query', {}, '0.9.0')).toBe(
      'The Edge extension (version 0.9.0) does not offer chrome_reading_list_query in this browser.',
    );
    expect(capabilityProblem(edge, 'chrome_reading_list_query', 'readingList.query', {})).toBe(
      'The Edge extension (version 0.9.0) does not offer chrome_reading_list_query in this browser.',
    );
  });

  it('refuses an argument added after the revision the extension declared', () => {
    expect(capabilityProblem(hello('0.8.0', { label: 'Chrome', capabilities: everything() }), 'chrome_tabs_list', 'tabs.list', { since: 5 }, '0.9.0', filtered)).toBe(
      'The Chrome extension is version 0.8.0, older than this server (0.9.0), and does not support the since argument of chrome_tabs_list. Nothing was sent to the browser. Ask the user to quit and reopen Chrome, which installs the waiting extension update. Until then, call chrome_tabs_list without it.',
    );
  });

  it('names several arguments and points Safari users to the Mac App Store', () => {
    const safari = hello('0.8.0', { browser: 'safari', capabilities: { 'tabs.list': 1 } });
    const problem = capabilityProblem(safari, 'safari_tabs_list', 'tabs.list', { since: 5, order: 'asc' }, undefined, {
      revision: 2,
      paramsSince: { since: 2, order: 2 },
    });
    expect(problem).toBe(
      'The Safari extension is version 0.8.0 and does not support the arguments since, order of safari_tabs_list. Nothing was sent to the browser. Ask the user to update Agent Browser Bridge from the Mac App Store. Until then, call safari_tabs_list without them.',
    );
  });

  it('does not check an extension that declares nothing', () => {
    expect(capabilityProblem(hello('0.7.0'), 'chrome_tabs_list', 'tabs.list', { since: 5 }, '0.9.0', filtered)).toBeUndefined();
  });

  it('allows the same argument once the extension declares the newer revision', () => {
    expect(capabilityProblem(hello('0.9.0', { capabilities: { 'tabs.list': 2 } }), 'chrome_tabs_list', 'tabs.list', { since: 5 }, '0.9.0', filtered)).toBeUndefined();
  });
});

describe('describeBrowser', () => {
  it('replaces the declared capabilities with the tools that are missing', () => {
    const described = describeBrowser(hello('0.9.0', { instanceId: 'aaaa1111', capabilities: without('readingList.query', 'topSites.get') }));
    expect(described).not.toHaveProperty('capabilities');
    expect(described).toMatchObject({ instanceId: 'aaaa1111', missingTools: ['chrome_reading_list_query', 'chrome_top_sites_get'] });
  });

  it('adds nothing for an extension that has every tool or declares none', () => {
    expect(describeBrowser(hello('0.9.0', { capabilities: everything() }))).toEqual(hello('0.9.0'));
    expect(describeBrowser(hello('0.7.0'))).toEqual(hello('0.7.0'));
  });

  it('keeps the update notice', () => {
    expect(describeBrowser(hello('0.3.0'))).toHaveProperty('notice');
  });
});
