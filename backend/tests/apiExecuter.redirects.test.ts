// Scripted axios responses let us test the redirect logic without any network.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const axiosMock = vi.hoisted(() => vi.fn());
vi.mock('axios', () => ({ default: axiosMock }));

// Fixed DNS answers: good.test and other.test are public, evil.test is private.
vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async (host: string) =>
    host === 'evil.test' ? [{ address: '10.0.0.1', family: 4 }] : [{ address: '93.184.216.34', family: 4 }]
  ),
}));

import { executeApiTest } from '../src/services/apiExecuter.js';

const redirect = (status: number, location: string) => ({ status, headers: { location }, data: null });
const ok = (status = 200) => ({ status, headers: {}, data: { ok: true } });

describe('executeApiTest redirects', () => {
  beforeEach(() => {
    delete process.env.ALLOW_PRIVATE_TARGETS;
    axiosMock.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('re-checks every hop: a redirect to a private address is blocked and never requested', async () => {
    axiosMock.mockResolvedValueOnce(redirect(302, 'http://evil.test/admin'));

    const result = await executeApiTest({ method: 'GET', url: 'http://good.test/' });

    expect(result.success).toBe(false);
    expect(result.error?.type).toBe('BLOCKED_URL');
    expect(axiosMock).toHaveBeenCalledTimes(1);
  });

  it('blocks a private first hop without making any request', async () => {
    const result = await executeApiTest({ method: 'GET', url: 'http://evil.test/' });
    expect(result.error?.type).toBe('BLOCKED_URL');
    expect(axiosMock).not.toHaveBeenCalled();
  });

  it('follows a safe redirect and reports the final status', async () => {
    axiosMock.mockResolvedValueOnce(redirect(301, '/next')).mockResolvedValueOnce(ok(204));

    const result = await executeApiTest({ method: 'GET', url: 'http://good.test/start' });

    expect(result.success).toBe(true);
    expect(result.statusCode).toBe(204);
    expect(axiosMock.mock.calls[1]![0].url).toBe('http://good.test/next');
  });

  it('drops credential headers on a cross-origin redirect but keeps them on a same-origin one', async () => {
    const headers = { Authorization: 'Bearer secret', Cookie: 'a=b', 'X-Trace': '1' };
    axiosMock
      .mockResolvedValueOnce(redirect(302, '/same-origin'))
      .mockResolvedValueOnce(redirect(302, 'http://other.test/'))
      .mockResolvedValueOnce(ok());

    await executeApiTest({ method: 'GET', url: 'http://good.test/', headers });

    expect(axiosMock.mock.calls[1]![0].headers).toEqual(headers);
    expect(axiosMock.mock.calls[2]![0].headers).toEqual({ 'X-Trace': '1' });
  });

  it('turns a POST into a GET without a body after a 302, and keeps the method on a 307', async () => {
    axiosMock.mockResolvedValueOnce(redirect(302, '/a')).mockResolvedValueOnce(ok());
    await executeApiTest({ method: 'POST', url: 'http://good.test/', body: { x: 1 } });
    expect(axiosMock.mock.calls[0]![0]).toMatchObject({ method: 'POST', data: { x: 1 } });
    expect(axiosMock.mock.calls[1]![0]).toMatchObject({ method: 'GET', data: undefined });

    axiosMock.mockReset();
    axiosMock.mockResolvedValueOnce(redirect(307, '/a')).mockResolvedValueOnce(ok());
    await executeApiTest({ method: 'POST', url: 'http://good.test/', body: { x: 1 } });
    expect(axiosMock.mock.calls[1]![0]).toMatchObject({ method: 'POST', data: { x: 1 } });
  });

  it('gives up after too many redirects', async () => {
    axiosMock.mockResolvedValue(redirect(302, '/loop'));
    const result = await executeApiTest({ method: 'GET', url: 'http://good.test/' });
    expect(result.success).toBe(false);
    expect(result.error?.message).toMatch(/Too many redirects/);
    expect(axiosMock).toHaveBeenCalledTimes(6); // the first request plus five redirects
  });

  it('times out even when the request never settles', async () => {
    axiosMock.mockImplementation(() => new Promise(() => {}));
    const result = await executeApiTest({ method: 'GET', url: 'http://good.test/', timeOutMs: 50 });
    expect(result.success).toBe(false);
    expect(result.error).toEqual({ type: 'TIMEOUT', message: 'Request timed out' });
  });

  it('caps the timeout at 30 seconds', async () => {
    vi.useFakeTimers();
    axiosMock.mockImplementation(() => new Promise(() => {}));

    const pending = executeApiTest({ method: 'GET', url: 'http://good.test/', timeOutMs: 600_000 });
    await vi.advanceTimersByTimeAsync(29_999);
    let settled = false;
    void pending.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect((await pending).error?.type).toBe('TIMEOUT');
  });

  it('strips hop-by-hop headers from the outgoing request', async () => {
    axiosMock.mockResolvedValueOnce(ok());
    await executeApiTest({
      method: 'GET',
      url: 'http://good.test/',
      headers: { Host: 'evil', 'Content-Length': '9', Connection: 'x', Accept: 'json' },
    });
    expect(axiosMock.mock.calls[0]![0].headers).toEqual({ Accept: 'json' });
  });
});
