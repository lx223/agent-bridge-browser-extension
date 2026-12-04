import { create, fromBinary, fromJson, toBinary, toJson, type JsonValue } from '@bufbuild/protobuf';
import { ValueSchema, type Value } from '@bufbuild/protobuf/wkt';
import {
  AgentInfoSchema,
  AgentSessionSchema,
  AgentsSchema,
  ExtensionMessageSchema,
  HelloSchema,
  PingSchema,
  PongSchema,
  ReloadingSchema,
  RequestSchema,
  ResponseSchema,
  ServerMessageSchema,
  type AgentActivity as ProtoAgentActivity,
  type AgentInfo as ProtoAgentInfo,
  type AgentSession as ProtoAgentSession,
  type ExtensionMessage,
  type ServerMessage,
} from './gen/agent_browser_bridge/v2/bridge_pb.ts';
import type { AgentActivity, AgentInfo, AgentSession, ExtensionToServer, ServerToExtension } from './messages.ts';

const DEFAULT_BROWSER = 'chrome';

const toValue = (value: unknown): Value => fromJson(ValueSchema, JSON.parse(JSON.stringify(value) ?? 'null') as JsonValue);

const fromValue = (value: Value | undefined): unknown => (value === undefined ? undefined : toJson(ValueSchema, value));

const toProtoAgentInfo = (agent: AgentInfo) =>
  create(AgentInfoSchema, {
    serverVersion: agent.serverVersion,
    client: agent.client ?? undefined,
    sessionId: agent.sessionId,
    startedAt: agent.startedAt,
    project: agent.project,
  });

const fromProtoAgentInfo = (agent: ProtoAgentInfo): AgentInfo => ({
  serverVersion: agent.serverVersion,
  client: agent.client ? { name: agent.client.name, version: agent.client.version } : null,
  ...(agent.sessionId !== undefined && { sessionId: agent.sessionId }),
  ...(agent.startedAt !== undefined && { startedAt: agent.startedAt }),
  ...(agent.project && { project: { name: agent.project.name, path: agent.project.path } }),
});

const toProtoAgentSession = ({ activity, ...agent }: AgentSession) =>
  create(AgentSessionSchema, { agent: toProtoAgentInfo(agent), activity });

const fromProtoActivity = (activity: ProtoAgentActivity): AgentActivity => ({
  lastUsedAt: activity.lastUsedAt,
  lastTool: activity.lastTool,
  calls: activity.calls,
  instances: activity.instances.map((use) => ({
    browser: use.browser,
    ...(use.instanceId !== undefined && { instanceId: use.instanceId }),
    ...(use.label !== undefined && { label: use.label }),
    ...(use.name !== undefined && { name: use.name }),
  })),
});

const fromProtoAgentSession = (session: ProtoAgentSession): AgentSession | undefined => {
  if (!session.agent) return undefined;
  const agent = fromProtoAgentInfo(session.agent);
  return session.activity ? { ...agent, activity: fromProtoActivity(session.activity) } : agent;
};

const extensionMessageOf = (msg: ExtensionToServer): ExtensionMessage['message'] => {
  switch (msg.type) {
    case 'hello':
      return {
        case: 'hello',
        value: create(HelloSchema, {
          protocolVersion: msg.protocolVersion,
          extensionVersion: msg.extensionVersion,
          userAgent: msg.userAgent,
          browser: msg.browser,
          instanceId: msg.instanceId,
          label: msg.label,
          name: msg.name,
        }),
      };
    case 'response':
      return {
        case: 'response',
        value: create(ResponseSchema, {
          id: msg.id,
          outcome: msg.ok ? { case: 'result', value: toValue(msg.result) } : { case: 'error', value: msg.error },
        }),
      };
    case 'ping':
      return { case: 'ping', value: create(PingSchema) };
    case 'reloading':
      return { case: 'reloading', value: create(ReloadingSchema) };
  }
};

export const encodeExtensionMessage = (msg: ExtensionToServer): Uint8Array =>
  toBinary(ExtensionMessageSchema, create(ExtensionMessageSchema, { message: extensionMessageOf(msg) }));

export function decodeExtensionMessage(data: Uint8Array): ExtensionToServer | undefined {
  let decoded: ExtensionMessage;
  try {
    decoded = fromBinary(ExtensionMessageSchema, data);
  } catch {
    return undefined;
  }
  const { message } = decoded;
  switch (message.case) {
    case 'hello': {
      const hello = message.value;
      return {
        type: 'hello',
        protocolVersion: hello.protocolVersion,
        extensionVersion: hello.extensionVersion,
        userAgent: hello.userAgent,
        browser: hello.browser || DEFAULT_BROWSER,
        ...(hello.instanceId !== undefined && { instanceId: hello.instanceId }),
        ...(hello.label !== undefined && { label: hello.label }),
        ...(hello.name !== undefined && { name: hello.name }),
      };
    }
    case 'response': {
      const { id, outcome } = message.value;
      if (outcome.case === 'result') return { type: 'response', id, ok: true, result: fromValue(outcome.value) };
      if (outcome.case === 'error') return { type: 'response', id, ok: false, error: outcome.value };
      return undefined;
    }
    case 'ping':
      return { type: 'ping' };
    case 'reloading':
      return { type: 'reloading' };
    default:
      return undefined;
  }
}

const serverMessageOf = (msg: ServerToExtension): ServerMessage['message'] => {
  switch (msg.type) {
    case 'request':
      return {
        case: 'request',
        value: create(RequestSchema, {
          id: msg.id,
          method: msg.method,
          params: msg.params === undefined ? undefined : toValue(msg.params),
          agent: msg.agent && toProtoAgentInfo(msg.agent),
        }),
      };
    case 'pong':
      return { case: 'pong', value: create(PongSchema) };
    case 'agents':
      return {
        case: 'agents',
        value: create(AgentsSchema, { agents: msg.agents.map(toProtoAgentSession) }),
      };
  }
};

export const encodeServerMessage = (msg: ServerToExtension): Uint8Array =>
  toBinary(ServerMessageSchema, create(ServerMessageSchema, { message: serverMessageOf(msg) }));

export function decodeServerMessage(data: Uint8Array): ServerToExtension | undefined {
  let decoded: ServerMessage;
  try {
    decoded = fromBinary(ServerMessageSchema, data);
  } catch {
    return undefined;
  }
  const { message } = decoded;
  switch (message.case) {
    case 'request': {
      const { id, method, params, agent } = message.value;
      return {
        type: 'request',
        id,
        method,
        params: fromValue(params),
        ...(agent && { agent: fromProtoAgentInfo(agent) }),
      };
    }
    case 'pong':
      return { type: 'pong' };
    case 'agents':
      return { type: 'agents', agents: message.value.agents.map(fromProtoAgentSession).filter((agent) => agent !== undefined) };
    default:
      return undefined;
  }
}
