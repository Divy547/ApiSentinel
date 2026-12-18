import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertSafeUrl, BlockedUrlError } from '../src/utils/urlGuards.js';

describe('assertSafeUrl', () => {
  const original = process.env.ALLOW_PRIVATE_TARGETS;
  beforeEach(() => {
    delete process.env.ALLOW_PRIVATE_TARGETS;
  });
  afterEach(() => {
    if (original === undefined) delete process.env.ALLOW_PRIVATE_TARGETS;
    else process.env.ALLOW_PRIVATE_TARGETS = original;
  });

  it.each([
    ['loopback', 'http://127.0.0.1/'],
    ['loopback range', 'http://127.1.2.3/'],
    ['private 10/8', 'http://10.0.0.5/'],
    ['private 172.16/12', 'http://172.20.1.1/'],
    ['private 192.168/16', 'http://192.168.1.1/'],
    ['cloud metadata', 'http://169.254.169.254/latest/meta-data'],
    ['CGNAT', 'http://100.64.0.1/'],
    ['unspecified', 'http://0.0.0.0/'],
    ['multicast', 'http://224.0.0.1/'],
    ['IPv6 loopback', 'http://[::1]/'],
    ['IPv6 unique local', 'http://[fd00::1]/'],
    ['IPv6 link-local', 'http://[fe80::1]/'],
    ['IPv4-mapped IPv6', 'http://[::ffff:127.0.0.1]/'],
    ['6to4', 'http://[2002:7f00:1::1]/'],
    ['localhost by name', 'http://localhost/'],
  ])('blocks %s', async (_label, url) => {
    await expect(assertSafeUrl(url)).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it.each([
    ['ftp scheme', 'ftp://example.com/'],
    ['file scheme', 'file:///etc/passwd'],
    ['not a URL', 'not a url'],
  ])('rejects %s as invalid', async (_label, url) => {
    await expect(assertSafeUrl(url)).rejects.toThrow('Invalid URL');
  });

  it.each([
    ['public IPv4', 'http://93.184.216.34/'],
    ['public IPv6', 'http://[2606:2800:220:1:248:1893:25c8:1946]/'],
  ])('allows a %s literal', async (_label, url) => {
    await expect(assertSafeUrl(url)).resolves.toBeUndefined();
  });

  it('allows private targets when ALLOW_PRIVATE_TARGETS=true', async () => {
    process.env.ALLOW_PRIVATE_TARGETS = 'true';
    await expect(assertSafeUrl('http://127.0.0.1:3001/')).resolves.toBeUndefined();
    await expect(assertSafeUrl('http://localhost/')).resolves.toBeUndefined();
  });

  it('still rejects non-http schemes when private targets are allowed', async () => {
    process.env.ALLOW_PRIVATE_TARGETS = 'true';
    await expect(assertSafeUrl('file:///etc/passwd')).rejects.toThrow('Invalid URL');
  });
});
