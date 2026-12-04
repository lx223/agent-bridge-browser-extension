import { z } from 'zod';

export const helloMessage = z.object({
  type: z.literal('hello'),
  protocolVersion: z.number().int(),
  extensionVersion: z.string(),
  userAgent: z.string(),
  browser: z.string().default('chrome'),
  instanceId: z.string().optional(),
  label: z.string().optional(),
  name: z.string().optional(),
});

export const agentProject = z.object({ name: z.string(), path: z.string() });

export const agentInfo = z.object({
  serverVersion: z.string(),
  client: z.object({ name: z.string(), version: z.string() }).nullable(),
  sessionId: z.string().optional(),
  startedAt: z.number().optional(),
  project: agentProject.optional(),
});

export const requestMessage = z.object({
  type: z.literal('request'),
  id: z.string(),
  method: z.string(),
  params: z.unknown(),
  browser: z.string().optional(),
  instance: z.string().optional(),
  agent: agentInfo.optional(),
});

export const responseMessage = z.discriminatedUnion('ok', [
  z.object({ type: z.literal('response'), id: z.string(), ok: z.literal(true), result: z.unknown() }),
  z.object({ type: z.literal('response'), id: z.string(), ok: z.literal(false), error: z.string() }),
]);

export type HelloMessage = z.infer<typeof helloMessage>;
export type RequestMessage = z.infer<typeof requestMessage>;
export type AgentInfo = z.infer<typeof agentInfo>;
export type AgentProject = z.infer<typeof agentProject>;
export type ResponseMessage = z.infer<typeof responseMessage>;

export interface AgentInstanceUse {
  browser: string;
  instanceId?: string;
  label?: string;
  name?: string;
}

export interface AgentActivity {
  lastUsedAt: number;
  lastTool: string;
  calls: number;
  instances: AgentInstanceUse[];
}

export type AgentSession = AgentInfo & { activity?: AgentActivity };

export type ExtensionRequest = Omit<RequestMessage, 'browser' | 'instance'>;
export type AgentsMessage = { type: 'agents'; agents: AgentSession[] };

export type ExtensionToServer = HelloMessage | ResponseMessage | { type: 'ping' } | { type: 'reloading' };
export type ServerToExtension = ExtensionRequest | { type: 'pong' } | AgentsMessage;

export const reconnectingInstance = z.object({
  browser: z.string(),
  instanceId: z.string().optional(),
  waitMs: z.number(),
});

export const relayStatusMessage = z.object({
  type: z.literal('status'),
  extension: helloMessage.nullable(),
  extensions: z.array(helloMessage).optional(),
  reconnecting: z.array(reconnectingInstance).optional(),
});

/** Relay → host: the relaying agent session, sent on joining and whenever it changes. */
export const relayAgentMessage = z.object({ type: z.literal('agent'), agent: agentInfo });

export const relayHandoverMessage = z.object({ type: z.literal('handover') });

export const relayToHost = z.union([requestMessage, relayAgentMessage]);
export const hostToRelay = z.union([responseMessage, relayStatusMessage, relayHandoverMessage]);

export type RelayStatusMessage = z.infer<typeof relayStatusMessage>;
export type ReconnectingInstance = z.infer<typeof reconnectingInstance>;
export type HostToRelay = z.infer<typeof hostToRelay>;
export type RelayToHost = z.infer<typeof relayToHost>;
