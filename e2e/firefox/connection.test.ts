import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { browserApis, browserToolName, IDENTIFY_INSTANCES_TOOL, methods, NAME_INSTANCE_TOOL, PROTOCOL_VERSION } from '@agent-browser-bridge/protocol';
import { EXTENSION_VERSION, sleep, type Tab } from '../support/harness.ts';
import { startFirefoxHarness, type FirefoxHarness } from '../support/firefox/harness.ts';
import { encodePacket, PacketReader } from '../support/firefox/remoteDebugging.ts';
import { openSetupPageInFirefox } from '../support/firefox/setupPage.ts';

const IDLE_LIMIT_MS = 30_000;
const IDLE_WATCH_MS = IDLE_LIMIT_MS + 12_000;

let harness: FirefoxHarness;

beforeAll(async () => {
  harness = await startFirefoxHarness({ agentName: 'e2e-agent' });
});

afterAll(async () => {
  await harness?.close();
});

const welcomePage = () => `${harness.origin}/src/welcome/index.html`;

describe('connecting an agent to Firefox', () => {
  it('connects the packaged extension to the packaged server as Firefox', async () => {
    const status = await harness.agent.waitUntilConnected();
    expect(status).toMatchObject({
      state: 'connected',
      role: 'host',
      browsers: [{ browser: 'firefox', label: 'Firefox', extensionVersion: EXTENSION_VERSION, protocolVersion: PROTOCOL_VERSION }],
    });
    expect(status.browsers[0]!.userAgent).toMatch(/Firefox\/\d+/);
    expect(status.browsers[0]!.instanceId).toMatch(/^[0-9a-f]{8}$/);
  });

  it('opens the setup page when the extension is installed', async () => {
    const opened = await harness.agent.call<Tab[]>('firefox_tabs_list', { url: `${harness.origin}/*` });
    expect(opened.map((tab) => ({ url: tab.url, title: tab.title }))).toEqual([{ url: welcomePage(), title: 'Agent Browser Bridge' }]);
  });

  it('offers the Firefox tools under their own names and nothing Firefox cannot do', async () => {
    const { tools } = await harness.agent.client.listTools();
    const offered = tools.map((tool) => tool.name).filter((name) => name.startsWith('firefox_'));
    expect(offered.sort()).toEqual(browserApis.firefox.map((method) => browserToolName('firefox', method)).sort());

    const missing = methods.filter((method) => !(browserApis.firefox as readonly string[]).includes(method)).map((method) => browserToolName('firefox', method));
    expect(missing).toEqual(expect.arrayContaining(['firefox_page_snapshot', 'firefox_reading_list_query', 'firefox_sessions_get_devices']));
    expect(offered.filter((name) => missing.includes(name))).toEqual([]);
  });

  it('describes the Firefox tools in Firefox terms', async () => {
    const { tools } = await harness.agent.client.listTools();
    const tool = (name: string) => tools.find((candidate) => candidate.name === name)!;
    const properties = (name: string) => Object.keys(tool(name).inputSchema.properties ?? {});

    expect(properties('firefox_windows_create')).not.toContain('focused');
    expect(properties('firefox_notifications_create')).toEqual(expect.not.arrayContaining(['contextMessage', 'requireInteraction', 'silent']));
    expect(tool('firefox_downloads_download').inputSchema.properties!.conflictAction).toMatchObject({ enum: ['uniquify', 'overwrite'] });
    for (const { name, description } of tools.filter((candidate) => candidate.name.startsWith('firefox_'))) {
      expect(description, name).not.toMatch(/chrome_|safari_/);
    }
  });

  it('refuses a tool Firefox does not have', async () => {
    await expect(harness.agent.raw('firefox_page_snapshot', { tabId: 1 })).resolves.toMatchObject({ isError: true });
  });

  it('accepts the connected instance id and rejects an unknown one', async () => {
    const { browsers: connected } = await harness.agent.waitUntilConnected();
    const listed = await harness.agent.call<Tab[]>('firefox_tabs_list', { instance: connected[0]!.instanceId });
    expect(listed.length).toBeGreaterThan(0);
    expect((await harness.agent.raw('firefox_tabs_list', { instance: 'missing' })).isError).toBe(true);
    const tagged = await harness.agent.raw('firefox_windows_list');
    expect(tagged.content.at(-1)).toEqual({ type: 'text', text: `Browser instance: ${connected[0]!.instanceId} (Firefox)` });
  });

  it('lets the agent identify Firefox, name it, and address it by name', async () => {
    const { instances } = await harness.agent.call<{ instances: Array<{ browser: string; instanceId: string; name: string | null }> }>(IDENTIFY_INSTANCES_TOOL);
    expect(instances).toMatchObject([{ browser: 'firefox', name: null }]);
    const id = instances[0]!.instanceId;

    expect(await harness.agent.call(NAME_INSTANCE_TOOL, { browser: 'firefox', instance: id, name: 'Personal' })).toEqual({ browser: 'firefox', instanceId: id, name: 'Personal' });
    expect((await harness.agent.waitUntilConnected()).browsers[0]).toMatchObject({ instanceId: id, name: 'Personal' });
    const byName = await harness.agent.raw('firefox_windows_list', { instance: 'personal' });
    expect(byName.content.at(-1)).toEqual({ type: 'text', text: `Browser instance: "Personal" (Firefox, ${id})` });

    await harness.agent.call(NAME_INSTANCE_TOOL, { browser: 'firefox', instance: 'Personal', name: '' });
    expect((await harness.agent.waitUntilConnected()).browsers[0]).not.toHaveProperty('name');
  });

  it('reports Chrome and Safari as not connected', async () => {
    for (const [tool, browser] of [['chrome_tabs_list', 'chrome'], ['safari_tabs_list', 'safari']] as const) {
      const result = await harness.agent.raw(tool);
      expect(result.isError).toBe(true);
      expect(result.text).toMatch(new RegExp(`not connected in ${browser}`, 'i'));
    }
  });

  it('shows the Firefox wording on the setup page, rendered by Firefox', async () => {
    const { browsers: connected } = await harness.agent.waitUntilConnected();
    const instanceId = connected[0]!.instanceId!;
    const status = {
      state: 'connected',
      url: 'ws://127.0.0.1',
      since: Date.now(),
      instanceId,
      agents: [
        {
          client: { name: 'e2e-agent', version: '0.0.0' },
          serverVersion: EXTENSION_VERSION,
          startedAt: Date.now(),
          activity: { lastUsedAt: Date.now(), lastTool: 'firefox_tabs_list', calls: 1, instances: [{ browser: 'firefox', label: 'Firefox', instanceId }] },
        },
      ],
    };
    const setup = await openSetupPageInFirefox({
      extensionDir: harness.extensionDir,
      extensionOrigin: harness.origin,
      sendMessage: async (message) => ((message as { type?: string }).type === 'RECONNECT' ? status : undefined),
    });
    try {
      const { page } = setup;
      await page.waitForSelector('#status[data-state="connected"]');
      await expect.poll(() => page.locator('#agents li.session .chip').allTextContents()).toEqual(['Firefox, this browser']);

      const visibleText = await page.locator('main').innerText();
      expect(visibleText).toContain('Let your AI agent organise your Firefox tabs and find things in your history and bookmarks.');
      expect(visibleText).toContain('With Firefox open, ask your agent:');
      expect(visibleText).toContain('Find the article I was reading in Firefox yesterday and open it again.');
      expect(visibleText).toContain('Changes made with firefox_plan_apply can be reverted');
      expect(visibleText).toContain('It cannot read or act in web pages in Firefox.');
      expect(visibleText).not.toMatch(/With Chrome open|chrome_plan_apply|debugging banner|Safari/);
      expect(await page.locator('[data-browser="chrome"]:visible, [data-browser="safari"]:visible').count()).toBe(0);
      expect(await page.locator('#analytics-setting').isVisible()).toBe(false);
      expect(setup.errors).toEqual([]);
    } finally {
      await setup.close();
    }
  });

  it(
    'stays connected while idle for longer than Firefox keeps an unused background page',
    async () => {
      const { browsers: before } = await harness.agent.waitUntilConnected();
      const deadline = Date.now() + IDLE_WATCH_MS;
      const dropped: string[] = [];
      while (Date.now() < deadline) {
        const status = await harness.agent.call<{ state: string }>('browser_status');
        if (status.state !== 'connected') dropped.push(status.state);
        await sleep(250);
      }
      expect(dropped).toEqual([]);
      const { browsers: after } = await harness.agent.waitUntilConnected();
      expect(after[0]!.instanceId).toBe(before[0]!.instanceId);
      expect((await harness.agent.call<Tab[]>('firefox_tabs_list')).length).toBeGreaterThan(0);
    },
    IDLE_WATCH_MS + 20_000,
  );

  it('reconnects to a new agent session', async () => {
    const { browsers: before } = await harness.agent.waitUntilConnected();
    const agent = await harness.restartAgent();
    const { browsers: after } = await agent.waitUntilConnected();
    expect(after).toMatchObject([{ browser: 'firefox', instanceId: before[0]!.instanceId }]);
    expect((await agent.call<Tab[]>('firefox_tabs_list')).length).toBeGreaterThan(0);
  });
});

describe('the Firefox remote debugging client that installs the extension', () => {
  it('frames a packet with its length in bytes, not characters', () => {
    expect(encodePacket({ to: 'root', type: 'getRoot' }).toString('utf-8')).toBe('30:{"to":"root","type":"getRoot"}');
    expect(encodePacket({ note: 'é' }).toString('utf-8')).toBe('13:{"note":"é"}');
  });

  it('reads packets that arrive split across chunks or several at once', () => {
    const reader = new PacketReader();
    const stream = Buffer.concat([encodePacket({ from: 'root', note: 'héllo' }), encodePacket({ from: 'addons', addon: { id: 'a@b' } })]);

    expect(reader.push(stream.subarray(0, 1))).toEqual([]);
    expect(reader.push(stream.subarray(1, 12))).toEqual([]);
    expect(reader.push(stream.subarray(12))).toEqual([
      { from: 'root', note: 'héllo' },
      { from: 'addons', addon: { id: 'a@b' } },
    ]);
    expect(reader.push(encodePacket({ from: 'root' }))).toEqual([{ from: 'root' }]);
  });

  it('refuses a stream that is not the remote debugging protocol', () => {
    expect(() => new PacketReader().push(Buffer.from('HTTP/1.1 400 Bad Request: nope'))).toThrow(/Not a remote debugging packet/);
  });
});
