import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

export const MAX_METADATA_BYTES = 16 * 1024;
export const METADATA_TIMEOUT_MS = 5_000;
export const MAX_METADATA_CACHE_MS = 24 * 60 * 60_000;

export interface FetchedMetadata {
  body: unknown;
  maxAgeMs: number;
}

export type MetadataFetcher = (url: URL) => Promise<FetchedMetadata>;

const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}

export const isPublicAddress = (address: string) => {
  const family = isIP(address);
  if (family === 0) return false;
  return !blocked.check(address, family === 4 ? 'ipv4' : 'ipv6');
};

export function metadataUrlProblem(url: URL): string | undefined {
  if (url.protocol !== 'https:') return 'must use https';
  if (url.port && url.port !== '443') return 'must use the default https port';
  if (url.username || url.password) return 'must not contain a user name or password';
  if (url.hash) return 'must not contain a fragment';
  if (url.pathname === '/' || url.pathname === '') return 'must have a path';
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) return 'must use a host name, not an address';
  if (!host.includes('.') || host.endsWith('.localhost') || host === 'localhost') return 'must use a public host name';
  return undefined;
}

const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses: LookupAddress[]) => {
    if (err) return callback(err, '', 0);
    const refused = addresses.find((entry) => !isPublicAddress(entry.address));
    if (!addresses.length || refused) {
      return callback(Object.assign(new Error(`${hostname} resolves to an address that is not public`), { code: 'ENOTPUBLIC' }), '', 0);
    }
    if (options.all) return (callback as unknown as (err: null, addresses: LookupAddress[]) => void)(null, addresses);
    callback(null, addresses[0]!.address, addresses[0]!.family);
  });
};

export const maxAgeOf = (cacheControl: string | undefined) => {
  if (!cacheControl || /(^|,)\s*(no-store|no-cache|private)\s*(,|$)/i.test(cacheControl)) return 0;
  const match = /(?:^|,)\s*max-age\s*=\s*"?(\d+)"?/i.exec(cacheControl);
  return match ? Math.min(Number(match[1]) * 1000, MAX_METADATA_CACHE_MS) : 0;
};

export const fetchClientMetadata: MetadataFetcher = (url) =>
  new Promise((resolve, reject) => {
    const problem = metadataUrlProblem(url);
    if (problem) return reject(new Error(`The client id ${problem}`));
    const req = request(url, { method: 'GET', lookup: publicOnlyLookup, headers: { accept: 'application/json' }, timeout: METADATA_TIMEOUT_MS }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`The client metadata document answered ${res.statusCode}`));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_METADATA_BYTES) {
          req.destroy(new Error('The client metadata document is too large'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        try {
          resolve({ body: JSON.parse(Buffer.concat(chunks).toString('utf8')), maxAgeMs: maxAgeOf(res.headers['cache-control']) });
        } catch {
          reject(new Error('The client metadata document is not valid JSON'));
        }
      });
      res.on('error', reject);
    });
    req.setTimeout(METADATA_TIMEOUT_MS, () => req.destroy(new Error('The client metadata document took too long')));
    const deadline = setTimeout(() => req.destroy(new Error('The client metadata document took too long')), METADATA_TIMEOUT_MS);
    req.on('close', () => clearTimeout(deadline));
    req.on('error', reject);
    req.end();
  });
