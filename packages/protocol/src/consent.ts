import { z } from 'zod';

export const CONSENT_ASK_METHOD = 'consent.ask';
export const CONSENT_CANCEL_METHOD = 'consent.cancel';
export const consentMethods = [CONSENT_ASK_METHOD, CONSENT_CANCEL_METHOD] as const;
export type ConsentMethod = (typeof consentMethods)[number];
export const isConsentMethod = (method: string): method is ConsentMethod => (consentMethods as readonly string[]).includes(method);

export const MAX_CONSENT_WAIT_MS = 10 * 60_000;
export const MAX_CLIENT_NAME_LENGTH = 100;
export const PAIRING_CODE_PATTERN = /^[A-Z2-9]{4}-[A-Z2-9]{4}$/;

export const consentId = z.string().regex(/^[A-Za-z0-9_-]{22,64}$/);

export const redirectKind = z.enum(['web', 'loopback', 'app']);

export const redirectTarget = z.object({
  kind: redirectKind,
  host: z.string().min(1).max(255),
});

export const clientIdentity = z.object({
  name: z.string().min(1).max(MAX_CLIENT_NAME_LENGTH),
  verifiedHost: z.string().min(1).max(255).optional(),
});

export const consentAskParams = z.object({
  consentId,
  client: clientIdentity,
  redirect: redirectTarget,
  pairingCode: z.string().regex(PAIRING_CODE_PATTERN),
  relayHost: z.string().min(1).max(255),
  timeoutMs: z.number().int().positive().max(MAX_CONSENT_WAIT_MS),
});

export const consentCancelParams = z.object({ consentId });

export const consentAnswer = z.enum(['allow', 'deny', 'closed', 'cancelled', 'expired']);

export const consentResult = z.object({ answer: consentAnswer });

export const consentCancelled = z.object({ removed: z.boolean() });

export type RedirectKind = z.infer<typeof redirectKind>;
export type RedirectTarget = z.infer<typeof redirectTarget>;
export type ClientIdentity = z.infer<typeof clientIdentity>;
export type ConsentAskParams = z.infer<typeof consentAskParams>;
export type ConsentCancelParams = z.infer<typeof consentCancelParams>;
export type ConsentAnswer = z.infer<typeof consentAnswer>;
export type ConsentResult = z.infer<typeof consentResult>;
export type ConsentCancelled = z.infer<typeof consentCancelled>;

export const remoteGrant = z.object({
  id: z.string().min(1).max(64),
  client: clientIdentity,
  redirect: redirectTarget,
  createdAt: z.number(),
  lastUsedAt: z.number(),
});

export const remoteGrantsMessage = z.object({ type: z.literal('remoteGrants'), grants: z.array(remoteGrant).max(256) });

export const remoteRevokeMessage = z.object({ type: z.literal('remoteRevoke'), grantId: z.string().min(1).max(64) });

export type RemoteGrant = z.infer<typeof remoteGrant>;
export type RemoteGrantsMessage = z.infer<typeof remoteGrantsMessage>;
export type RemoteRevokeMessage = z.infer<typeof remoteRevokeMessage>;
