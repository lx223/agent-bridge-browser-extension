import { describe, expect, it } from 'vitest';
import { fetchClientMetadata, isPublicAddress, maxAgeOf, MAX_METADATA_CACHE_MS, metadataUrlProblem } from './clientMetadata.ts';

describe('client metadata fetching', () => {
  it('only treats public addresses as public', () => {
    for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fc00::1', 'fe80::1', '::ffff:127.0.0.1', 'not-an-ip']) {
      expect(isPublicAddress(address), address).toBe(false);
    }
    for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) expect(isPublicAddress(address), address).toBe(true);
  });

  it('only fetches https URLs with a path on a public host name', () => {
    expect(metadataUrlProblem(new URL('https://claude.ai/oauth/client.json'))).toBeUndefined();
    expect(metadataUrlProblem(new URL('http://claude.ai/client.json'))).toMatch(/https/);
    expect(metadataUrlProblem(new URL('https://claude.ai/'))).toMatch(/path/);
    expect(metadataUrlProblem(new URL('https://claude.ai:8443/client.json'))).toMatch(/port/);
    expect(metadataUrlProblem(new URL('https://127.0.0.1/client.json'))).toMatch(/address/);
    expect(metadataUrlProblem(new URL('https://[::1]/client.json'))).toMatch(/address/);
    expect(metadataUrlProblem(new URL('https://localhost/client.json'))).toMatch(/public/);
    expect(metadataUrlProblem(new URL('https://intranet/client.json'))).toMatch(/public/);
    expect(metadataUrlProblem(new URL('https://user:pw@claude.ai/client.json'))).toMatch(/user/);
  });

  it('refuses before connecting when the URL is not allowed', async () => {
    await expect(fetchClientMetadata(new URL('https://127.0.0.1/client.json'))).rejects.toThrow(/address/);
  });

  it('caches only as long as the response allows, at most a day', () => {
    expect(maxAgeOf(undefined)).toBe(0);
    expect(maxAgeOf('no-store')).toBe(0);
    expect(maxAgeOf('private, max-age=60')).toBe(0);
    expect(maxAgeOf('public, max-age=60')).toBe(60_000);
    expect(maxAgeOf('max-age=999999999')).toBe(MAX_METADATA_CACHE_MS);
  });
});
