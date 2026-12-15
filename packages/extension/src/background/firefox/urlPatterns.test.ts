import { describe, expect, it } from 'vitest';
import { namesPort, portOf, splitPort } from './urlPatterns.ts';

describe('splitPort', () => {
  it('takes the port out of a match pattern, which Firefox would otherwise match nothing with', () => {
    expect(splitPort('http://localhost:3000/*')).toEqual({ pattern: 'http://localhost/*', port: '3000' });
    expect(splitPort('*://127.0.0.1:8080/app/*')).toEqual({ pattern: '*://127.0.0.1/app/*', port: '8080' });
    expect(splitPort('https://*.example.com:8443/')).toEqual({ pattern: 'https://*.example.com/', port: '8443' });
  });

  it('treats a wildcard port as any port', () => {
    expect(splitPort('http://localhost:*/*')).toEqual({ pattern: 'http://localhost/*' });
  });

  it('leaves patterns without a port alone', () => {
    for (const pattern of ['*://*.example.com/*', 'https://example.com/a:1', '<all_urls>', 'http://localhost/*', 'not a pattern', '', 'https://example.com/path:8080/x']) {
      expect(splitPort(pattern)).toEqual({ pattern });
      expect(namesPort(pattern)).toBe(false);
    }
  });

  it('understands IPv6 hosts', () => {
    expect(splitPort('http://[::1]/*')).toEqual({ pattern: 'http://[::1]/*' });
    expect(splitPort('http://[::1]:9000/*')).toEqual({ pattern: 'http://[::1]/*', port: '9000' });
  });

  it('keeps a pattern that has no path', () => {
    expect(splitPort('http://localhost:3000')).toEqual({ pattern: 'http://localhost', port: '3000' });
  });

  it('says whether a pattern names a port', () => {
    expect(namesPort('http://localhost:3000/*')).toBe(true);
    expect(namesPort('http://localhost:*/*')).toBe(true);
  });
});

describe('portOf', () => {
  it('reads the port of a URL', () => {
    expect(portOf('http://localhost:3000/a')).toBe('3000');
    expect(portOf('https://example.com:8443/')).toBe('8443');
  });

  it('fills in the default port of the scheme', () => {
    expect(portOf('http://example.com/')).toBe('80');
    expect(portOf('https://example.com/')).toBe('443');
  });

  it('has no port for pages that are not on a server', () => {
    expect(portOf('about:blank')).toBeUndefined();
    expect(portOf('moz-extension://1b2c3d4e/page.html')).toBeUndefined();
    expect(portOf('not a url')).toBeUndefined();
    expect(portOf(undefined)).toBeUndefined();
    expect(portOf('')).toBeUndefined();
  });
});
