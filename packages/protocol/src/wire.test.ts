import { create, toBinary } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';
import { ExtensionMessageSchema, ResponseSchema } from './gen/agent_browser_bridge/v2/bridge_pb.ts';
import type { AgentSession, ExtensionToServer, ServerToExtension } from './messages.ts';
import { decodeExtensionMessage, decodeServerMessage, encodeExtensionMessage, encodeServerMessage } from './wire.ts';

const fromExtension = (msg: ExtensionToServer) => decodeExtensionMessage(encodeExtensionMessage(msg));
const fromServer = (msg: ServerToExtension) => decodeServerMessage(encodeServerMessage(msg));

const agent = {
  serverVersion: '0.7.0',
  client: { name: 'claude-code', version: '2.1.0' },
  sessionId: 'session-1',
  startedAt: 1_765_000_000_123,
  project: { name: 'shop', path: '/work/shop' },
};

describe('extension messages', () => {
  it.each<ExtensionToServer>([
    {
      type: 'hello',
      protocolVersion: 2,
      extensionVersion: '0.7.0',
      userAgent: 'Mozilla/5.0',
      browser: 'safari',
      instanceId: 'aaaa1111',
      label: 'Safari',
      name: 'Work',
    },
    { type: 'hello', protocolVersion: 2, extensionVersion: '0.7.0', userAgent: 'Mozilla/5.0', browser: 'chrome' },
    { type: 'response', id: 'r1', ok: true, result: { tabs: [{ id: 1, title: 'Docs', pinned: false }], next: null } },
    { type: 'response', id: 'r2', ok: true, result: 'text' },
    { type: 'response', id: 'r3', ok: false, error: 'No tab with id: 5.' },
    { type: 'ping' },
    { type: 'reloading' },
  ])('round-trips $type', (msg) => {
    expect(fromExtension(msg)).toStrictEqual(msg);
  });

  it('sends results the way JSON would', () => {
    expect(fromExtension({ type: 'response', id: 'r', ok: true, result: { kept: 1, dropped: undefined, when: new Date(0) } })).toStrictEqual({
      type: 'response',
      id: 'r',
      ok: true,
      result: { kept: 1, when: '1970-01-01T00:00:00.000Z' },
    });
    expect(fromExtension({ type: 'response', id: 'r', ok: true, result: undefined })).toStrictEqual({ type: 'response', id: 'r', ok: true, result: null });
  });

  it('treats a hello without a browser as Chrome', () => {
    expect(fromExtension({ type: 'hello', protocolVersion: 2, extensionVersion: '0.7.0', userAgent: 'test', browser: '' })).toMatchObject({ browser: 'chrome' });
  });

  it('ignores bytes it cannot read and messages it does not know', () => {
    expect(decodeExtensionMessage(new Uint8Array([0xff, 0xff, 0xff]))).toBeUndefined();
    expect(decodeExtensionMessage(toBinary(ExtensionMessageSchema, create(ExtensionMessageSchema)))).toBeUndefined();
    const outcomeless = create(ExtensionMessageSchema, { message: { case: 'response', value: create(ResponseSchema, { id: 'r' }) } });
    expect(decodeExtensionMessage(toBinary(ExtensionMessageSchema, outcomeless))).toBeUndefined();
  });
});

describe('server messages', () => {
  it('round-trips a request with its agent', () => {
    const msg: ServerToExtension = { type: 'request', id: 'q1', method: 'tabs.list', params: { windowId: 3, url: ['*://a/*'] }, agent };
    expect(fromServer(msg)).toStrictEqual(msg);
  });

  it('leaves params out when the request has none', () => {
    expect(fromServer({ type: 'request', id: 'q2', method: 'plan.undo', params: undefined })).toStrictEqual({
      type: 'request',
      id: 'q2',
      method: 'plan.undo',
      params: undefined,
    });
  });

  it('keeps an agent that has not named its client yet', () => {
    const starting = { serverVersion: '0.7.0', client: null };
    expect(fromServer({ type: 'request', id: 'q3', method: 'tabs.list', params: {}, agent: starting })).toMatchObject({ agent: starting });
  });

  it('round-trips the agent sessions with their activity', () => {
    const agents: AgentSession[] = [
      {
        ...agent,
        activity: {
          lastUsedAt: 1_765_000_100_456,
          lastTool: 'chrome_tabs_list',
          calls: 4,
          instances: [{ browser: 'chrome', instanceId: 'aaaa1111', label: 'Chrome', name: 'Work' }, { browser: 'safari' }],
        },
      },
      { serverVersion: '0.6.0', client: null },
    ];
    expect(fromServer({ type: 'agents', agents })).toStrictEqual({ type: 'agents', agents });
  });

  it('round-trips pong', () => {
    expect(fromServer({ type: 'pong' })).toStrictEqual({ type: 'pong' });
  });

  it('ignores bytes it cannot read', () => {
    expect(decodeServerMessage(new Uint8Array([0xff, 0xff, 0xff]))).toBeUndefined();
  });
});
