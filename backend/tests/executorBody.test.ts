// Response body handling and the DNS-rebinding guard, over real HTTP on a local server.
import dns from 'node:dns';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// Resolve names the test chooses. Real names are never looked up.
const resolved = vi.hoisted(() => ({ map: new Map<string, string[]>(), pre: new Map<string, string[]>() }));
vi.mock('node:dns', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:dns')>();
  const lookup = (hostname: string, options: any, callback: any) => {
    const cb = typeof options === 'function' ? options : callback;
    const addrs = resolved.map.get(hostname);
    if (!addrs) return actual.lookup(hostname, options, callback);
    cb(null, addrs.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));
  };
  return { ...actual, default: { ...actual, lookup }, lookup };
});
vi.mock('node:dns/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:dns/promises')>();
  const lookup = async (hostname: string, options: any) => {
    // dns/promises is what the URL pre-check uses; it can be given a different answer.
    const addrs = resolved.pre.get(hostname) ?? resolved.map.get(hostname);
    if (!addrs) return actual.lookup(hostname, options);
    return addrs.map((address) => ({ address, family: 4 }));
  };
  return { ...actual, default: { ...actual, lookup }, lookup };
});

import { executeApiTest, MAX_BODY_BYTES } from '../src/services/apiExecuter.js';
import { createGuardedLookup, isPublicAddress } from '../src/utils/urlGuards.js';

let server: http.Server;
let port: number;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/huge') {
      // Streams far more than the cap and notes whether the client hung up.
      res.setHeader('content-type', 'text/plain');
      const chunk = Buffer.alloc(64 * 1024, 'a');
      let sent = 0;
      const write = () => {
        while (sent < 50 * 1024 * 1024) {
          sent += chunk.length;
          if (!res.write(chunk)) return void res.once('drain', write);
        }
        res.end();
      };
      write();
    } else if (req.url === '/json') {
      res.setHeader('content-type', 'application/json');
      res.end('{"status":"ok","items":[1,2]}');
    } else if (req.url === '/text') {
      res.setHeader('content-type', 'text/html');
      res.end('<html>hello world</html>');
    } else if (req.url === '/badjson') {
      res.setHeader('content-type', 'application/json');
      res.end('{oops');
    } else {
      res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});
afterEach(() => {
  resolved.map.clear();
  resolved.pre.clear();
  delete process.env.ALLOW_PRIVATE_TARGETS;
});

describe('response body', () => {
  beforeAll(() => {
    process.env.ALLOW_PRIVATE_TARGETS = 'true';
  });
  const run = (path: string) => {
    process.env.ALLOW_PRIVATE_TARGETS = 'true';
    return executeApiTest({ method: 'GET', url: `http://127.0.0.1:${port}${path}` });
  };

  it('parses JSON and keeps the raw text', async () => {
    const r = await run('/json');
    expect(r.data).toEqual({ status: 'ok', items: [1, 2] });
    expect(r.rawBody).toBe('{"status":"ok","items":[1,2]}');
    expect(r.bodyTruncated).toBe(false);
  });

  it('returns text as text, and malformed JSON as text', async () => {
    expect((await run('/text')).data).toBe('<html>hello world</html>');
    expect((await run('/badjson')).data).toBe('{oops');
  });

  it('reads at most the cap from a huge response, flags it, and stops downloading', async () => {
    const started = Date.now();
    const r = await run('/huge');
    expect(r.success).toBe(true);
    expect(r.statusCode).toBe(200);
    expect(r.bodyTruncated).toBe(true);
    expect(r.rawBody.length).toBe(MAX_BODY_BYTES);
    expect(Date.now() - started).toBeLessThan(5000); // 50 MB was not read
  });
});

describe('DNS rebinding guard', () => {
  it('connects to the address it checked, not to one resolved later', async () => {
    // The name resolves to loopback. With private targets allowed, the request must reach
    // the local server through that answer, which shows the connection uses the lookup result.
    process.env.ALLOW_PRIVATE_TARGETS = 'true';
    resolved.map.set('pinned.test', ['127.0.0.1']);
    const r = await executeApiTest({ method: 'GET', url: `http://pinned.test:${port}/json` });
    expect(r.statusCode).toBe(200);
  });

  it('blocks a name whose connection-time answer is private, even if a pre-check saw a public one', async () => {
    // The pre-check (dns/promises) is told the name is public; the connection (dns.lookup) is not.
    resolved.pre.set('rebind.test', ['93.184.216.34']);
    resolved.map.set('rebind.test', ['127.0.0.1']);

    const r = await executeApiTest({ method: 'GET', url: `http://rebind.test:${port}/json` });

    expect(r.success).toBe(false);
    expect(r.error?.type).toBe('BLOCKED_URL');
    expect(r.error?.message).toMatch(/Private or local/);
  });
});

describe('createGuardedLookup', () => {
  const fakeResolver = (addresses: string[]) =>
    ((host: string, opts: any, cb: any) =>
      cb(null, addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })))) as unknown as typeof dns.lookup;
  const call = (resolver: typeof dns.lookup, opts: object = {}) =>
    new Promise<{ err: any; address?: any; family?: any }>((resolve) =>
      createGuardedLookup(resolver)('x.test', opts as any, (err: any, address: any, family: any) => resolve({ err, address, family }))
    );

  it('returns the checked address for a public name', async () => {
    expect(await call(fakeResolver(['93.184.216.34']))).toMatchObject({ err: null, address: '93.184.216.34', family: 4 });
  });

  it('returns every checked address when asked for all', async () => {
    const { address } = await call(fakeResolver(['93.184.216.34', '2606:2800:220:1::1']), { all: true });
    expect(address).toHaveLength(2);
  });

  it.each([['127.0.0.1'], ['10.1.2.3'], ['169.254.169.254'], ['::1'], ['fe80::1']])('blocks %s', async (ip) => {
    const { err } = await call(fakeResolver([ip]));
    expect(err?.code).toBe('ERR_BLOCKED_URL');
  });

  it('blocks a name with any private address among public ones', async () => {
    const { err } = await call(fakeResolver(['93.184.216.34', '127.0.0.1']));
    expect(err?.code).toBe('ERR_BLOCKED_URL');
  });

  it('passes resolver errors through', async () => {
    const failing = ((h: string, o: any, cb: any) => cb(Object.assign(new Error('nx'), { code: 'ENOTFOUND' }))) as unknown as typeof dns.lookup;
    expect((await call(failing)).err.code).toBe('ENOTFOUND');
  });

  it('isPublicAddress agrees', () => {
    expect(isPublicAddress('8.8.8.8')).toBe(true);
    expect(isPublicAddress('192.168.0.1')).toBe(false);
  });
});
