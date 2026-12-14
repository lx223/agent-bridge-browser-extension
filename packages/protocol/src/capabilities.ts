import { z } from 'zod';
import { browserApis, browserToolName, toolDefinitions, type Browser, type Method } from './tools.ts';

export const capabilities = z.record(z.string(), z.number().int().positive());
export type Capabilities = z.infer<typeof capabilities>;

export interface Revisioned {
  revision?: number;
  paramsSince?: Readonly<Record<string, number>>;
}

export const FIRST_REVISION = 1;

const revisioned = (method: Method): Revisioned => toolDefinitions[method] as Revisioned;

export const methodRevision = (method: Method): number => revisioned(method).revision ?? FIRST_REVISION;

export const isToolMethod = (method: string): method is Method => Object.hasOwn(toolDefinitions, method);

export const isBrowser = (browser: string): browser is Browser => Object.hasOwn(browserApis, browser);

export type CapabilityGap = { kind: 'method' } | { kind: 'params'; params: string[] };

const givenParams = (params: unknown): Record<string, unknown> => (params !== null && typeof params === 'object' ? (params as Record<string, unknown>) : {});

export function capabilityGap(
  declared: Capabilities | undefined,
  method: string,
  params: unknown,
  definition: Revisioned = isToolMethod(method) ? revisioned(method) : {},
): CapabilityGap | undefined {
  const revision = declared ? declared[method] : FIRST_REVISION;
  if (revision === undefined) return { kind: 'method' };
  const given = givenParams(params);
  const tooNew = Object.entries(definition.paramsSince ?? {})
    .filter(([name, since]) => since > revision && given[name] !== undefined)
    .map(([name]) => name);
  return tooNew.length ? { kind: 'params', params: tooNew } : undefined;
}

export function missingTools(browser: string, declared: Capabilities): string[] {
  if (!isBrowser(browser)) return [];
  return browserApis[browser].filter((method) => declared[method] === undefined).map((method) => browserToolName(browser, method));
}
