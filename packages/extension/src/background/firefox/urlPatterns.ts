const HOST_AND_PATH = /^([a-z*][a-z0-9+.*-]*:\/\/)([^/]*)(\/.*)?$/i;
const HOST_WITH_PORT = /^(.+):(\d+|\*)$/;
const DEFAULT_PORTS: Record<string, string> = { 'http:': '80', 'https:': '443', 'ws:': '80', 'wss:': '443', 'ftp:': '21' };

export interface PortPattern {
  pattern: string;
  port?: string;
}

export function splitPort(pattern: string): PortPattern {
  const parts = HOST_AND_PATH.exec(pattern);
  if (!parts) return { pattern };
  const [, scheme, host, path = ''] = parts as unknown as [string, string, string, string | undefined];
  const withPort = HOST_WITH_PORT.exec(host);
  if (!withPort) return { pattern };
  const [, hostname, port] = withPort as unknown as [string, string, string];
  return port === '*' ? { pattern: `${scheme}${hostname}${path}` } : { pattern: `${scheme}${hostname}${path}`, port };
}

export function portOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const { port, protocol } = new URL(url);
    return port || DEFAULT_PORTS[protocol];
  } catch {
    return undefined;
  }
}

export const namesPort = (pattern: string) => splitPort(pattern).pattern !== pattern;
