import { browserLabels, capabilityGap, isToolMethod, missingTools, type Browser, type HelloMessage, type Revisioned } from '@agent-browser-bridge/protocol';
import { isNewerVersion } from './version.ts';

export const SELF_UPDATING_EXTENSION_VERSION = '0.4.0';

const labelOf = (hello: HelloMessage) => hello.label ?? browserLabels[hello.browser as Browser] ?? hello.browser;

function howToUpdate(hello: HelloMessage) {
  if (hello.browser === 'safari') return 'Ask the user to update Agent Browser Bridge from the Mac App Store.';
  return `Ask the user to quit and reopen ${labelOf(hello)}, which installs the waiting extension update.`;
}

export function missingToolMessage(hello: HelloMessage, tool: string, serverVersion?: string) {
  const comparison = serverVersion ? `, older than this server (${serverVersion}),` : '';
  return `The ${labelOf(hello)} extension is version ${hello.extensionVersion}${comparison} and does not have ${tool}. ${howToUpdate(hello)}`;
}

export function updateNotice(hello: HelloMessage): string | undefined {
  if (hello.browser === 'safari' || !isNewerVersion(SELF_UPDATING_EXTENSION_VERSION, hello.extensionVersion)) return undefined;
  const label = labelOf(hello);
  return `The ${label} extension is version ${hello.extensionVersion}, which cannot install updates while it is connected to an agent. Tell the user to quit and reopen ${label} to install the latest version.`;
}

const listed = (names: string[]) => (names.length === 1 ? `the ${names[0]} argument` : `the arguments ${names.join(', ')}`);

export function capabilityProblem(
  hello: HelloMessage,
  tool: string,
  method: string,
  params: unknown,
  serverVersion?: string,
  definition?: Revisioned,
): string | undefined {
  if (!hello.capabilities || (!isToolMethod(method) && !definition)) return undefined;
  const gap = capabilityGap(hello.capabilities, method, params, definition);
  if (!gap) return undefined;
  const outdated = serverVersion !== undefined && isNewerVersion(serverVersion, hello.extensionVersion);
  if (gap.kind === 'method') {
    if (outdated) return missingToolMessage(hello, tool, serverVersion);
    return `The ${labelOf(hello)} extension (version ${hello.extensionVersion}) does not offer ${tool} in this browser.`;
  }
  const comparison = outdated ? `, older than this server (${serverVersion}),` : '';
  return `The ${labelOf(hello)} extension is version ${hello.extensionVersion}${comparison} and does not support ${listed(gap.params)} of ${tool}. Nothing was sent to the browser. ${howToUpdate(hello)} Until then, call ${tool} without ${gap.params.length === 1 ? 'it' : 'them'}.`;
}

export function describeBrowser({ capabilities, ...hello }: HelloMessage) {
  const notice = updateNotice(hello);
  const missing = capabilities ? missingTools(hello.browser, capabilities) : [];
  return { ...hello, ...(notice !== undefined && { notice }), ...(missing.length > 0 && { missingTools: missing }) };
}
