// Real HTTP against a local server, to check what the mocked tests cannot.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { executeApiTest } from '../src/services/apiExecuter.js';

let server: http.Server;
let base: string;

beforeAll(async () => {
  process.env.ALLOW_PRIVATE_TARGETS = 'true';
  server = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    if (url.pathname === '/status') {
      res.statusCode = Number(url.searchParams.get('code'));
      res.end('{}');
    } else if (url.pathname === '/hop') {
      res.statusCode = 302;
      res.setHeader('location', '/status?code=404');
      res.end();
    } else if (url.pathname === '/echo') {
      res.setHeader('content-type', 'application/json');
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => res.end(JSON.stringify({ method: req.method, query: url.search, body })));
    } else if (url.pathname === '/hang') {
      // never answers
    } else {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  delete process.env.ALLOW_PRIVATE_TARGETS;
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

describe('executeApiTest over real HTTP', () => {
  it.each([200, 401, 404, 500, 503])('returns status %i without throwing', async (code) => {
    const result = await executeApiTest({ method: 'GET', url: `${base}/status`, queryParams: { code: String(code) } });
    expect(result.success).toBe(true);
    expect(result.statusCode).toBe(code);
    expect(result.error).toBeNull();
    expect(result.responseTime).toBeGreaterThanOrEqual(0);
  });

  it('follows a redirect to the final response', async () => {
    const result = await executeApiTest({ method: 'GET', url: `${base}/hop` });
    expect(result.statusCode).toBe(404);
  });

  it('sends query params and a JSON body', async () => {
    const result = await executeApiTest({
      method: 'POST',
      url: `${base}/echo`,
      queryParams: { a: '1' },
      body: { hello: 'world' },
    });
    expect(result.data).toEqual({ method: 'POST', query: '?a=1', body: '{"hello":"world"}' });
  });

  it('reports a timeout for a server that never answers', async () => {
    const result = await executeApiTest({ method: 'GET', url: `${base}/hang`, timeOutMs: 150 });
    expect(result.success).toBe(false);
    expect(result.statusCode).toBeNull();
    expect(result.error?.type).toBe('TIMEOUT');
  });

  it('reports a network error when nothing is listening', async () => {
    const closed = http.createServer();
    await new Promise<void>((r) => closed.listen(0, '127.0.0.1', r));
    const port = (closed.address() as AddressInfo).port;
    await new Promise((r) => closed.close(r));

    const result = await executeApiTest({ method: 'GET', url: `http://127.0.0.1:${port}/` });
    expect(result.success).toBe(false);
    expect(result.error?.type).toBe('NETWORK_ERROR');
  });
});
