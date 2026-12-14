import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { argv } from 'node:process';
import { chromium } from 'playwright';
import { createTestBridge } from '../support/harness.ts';

const ROOT = resolve(import.meta.dirname, '../..');
const MANUAL_DIR = join(ROOT, '.manual/chrome');
const EXTENSION_DIR = join(MANUAL_DIR, 'extension');
const PROFILE_DIR = join(MANUAL_DIR, 'profile');
const SERVER_ENTRY = join(ROOT, 'packages/server/dist/index.js');
const PORT = 17374;

if (argv.includes('--fresh')) rmSync(PROFILE_DIR, { recursive: true, force: true });

const { port, extensionDir } = await createTestBridge({ port: PORT, extensionDir: EXTENSION_DIR });

const context = await chromium.launchPersistentContext(PROFILE_DIR, {
  channel: 'chromium',
  headless: false,
  viewport: null,
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`, '--enable-features=WebMCP'],
});

const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const extensionId = new URL(worker.url()).host;
const welcome = context.pages()[0] ?? (await context.newPage());
await welcome.goto(`chrome-extension://${extensionId}/src/welcome/index.html`);

console.log(`
Chromium is open with this checkout's extension, connecting only to port ${port}.
Profile: ${PROFILE_DIR} (kept between runs; pass --fresh to start empty)

Point an agent at the same port, for example:

  claude mcp add agent-browser-bridge-dev -e AGENT_BROWSER_BRIDGE_PORT=${port} -e AGENT_BROWSER_BRIDGE_WORKER=1 -- node ${SERVER_ENTRY}

Close the browser window or press Ctrl+C to stop.
`);

const stop = () => context.close().catch(() => {});
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
await new Promise((done) => context.once('close', done));
