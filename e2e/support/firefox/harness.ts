import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, Page } from 'playwright';
import { packageForFirefox } from '../../../packages/extension/src/firefoxPackage.ts';
import { serveFixtures, sleep, startAgent, testBridge, type Agent, type Tab } from '../harness.ts';
import { launchFirefoxWithExtension, type FirefoxProfile } from './launch.ts';

const PAGE_TIMEOUT_MS = 10_000;

export interface FirefoxHarness {
  agent: Agent;
  context: BrowserContext;
  origin: string;
  extensionDir: string;
  downloads: string;
  fixture(name: string): string;
  openFixture(name: string): Promise<Tab>;
  pageOf(tab: Tab): Promise<Page>;
  restartAgent(): Promise<Agent>;
  close(): Promise<void>;
}

export interface FirefoxHarnessOptions {
  agentName?: string;
}

export async function startFirefoxHarness(options: FirefoxHarnessOptions = {}): Promise<FirefoxHarness> {
  const bridge = await testBridge();
  const extensionDir = packageForFirefox(bridge.extensionDir, join(mkdtempSync(join(tmpdir(), 'agent-browser-bridge-e2e-firefox-extension-')), 'extension'));
  const fixtures = await serveFixtures();
  const fixturePort = (fixtures.address() as { port: number }).port;
  let agent: Agent | undefined;
  let profile: FirefoxProfile | undefined;
  const close = async () => {
    await agent?.close().catch(() => {});
    await profile?.close();
    await new Promise((done) => fixtures.close(done));
    rmSync(join(extensionDir, '..'), { recursive: true, force: true });
  };

  try {
    const launchAgent = () => startAgent(options.agentName);
    agent = await launchAgent();
    profile = await launchFirefoxWithExtension(extensionDir);
    await agent.waitUntilConnected();
    const { context, origin, downloads } = profile;
    const fixture = (name: string) => `http://127.0.0.1:${fixturePort}/${name}`;
    let current = agent;
    agent = undefined;

    return {
      get agent() {
        return current;
      },
      context,
      origin,
      extensionDir,
      downloads,
      fixture,
      openFixture: (name) => current.call<Tab>('firefox_tabs_create', { url: fixture(name) }),
      async pageOf(tab) {
        const deadline = Date.now() + PAGE_TIMEOUT_MS;
        for (;;) {
          const page = context.pages().find((candidate) => candidate.url() === tab.url);
          if (page) return page;
          if (Date.now() > deadline) throw new Error(`Firefox has no page at ${tab.url}`);
          await sleep(100);
        }
      },
      async restartAgent() {
        await current.close();
        current = await launchAgent();
        return current;
      },
      async close() {
        await current.close().catch(() => {});
        await close();
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
