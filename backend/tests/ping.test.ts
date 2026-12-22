import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';

const fetchMock = vi.fn();
const answer = (status: number) => new Response('{}', { status });
const settle = () => new Promise((r) => setTimeout(r, 30));
const ping = (app: ReturnType<typeof createApp>) => request(app).post('/api/public/ping').set('Origin', 'https://portfolio.example');

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => answer(201));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('EMAIL_PROVIDER', 'brevo');
  vi.stubEnv('EMAIL_API_KEY', 'secret-key');
  vi.stubEnv('EMAIL_FROM', 'alerts@sentinel.test');
  vi.stubEnv('PING_EMAIL', 'owner@example.com');
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => vi.unstubAllGlobals());

describe('POST /api/public/ping', () => {
  it('emails the owner when a page on another site calls it', async () => {
    const res = await ping(createApp());
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
    expect(body.to).toEqual([{ email: 'owner@example.com' }]);
    expect(body.textContent).toMatch(/^Someone opened your hidden page, at .+ IST\.$/);
  });

  it('ignores everything the caller sends', async () => {
    await ping(createApp()).send({ to: 'victim@example.com', subject: 'spam', text: 'spam' });
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![1].body).not.toMatch(/victim|spam/);
  });

  it('does nothing when PING_EMAIL is not set', async () => {
    vi.stubEnv('PING_EMAIL', '');
    expect((await ping(createApp())).status).toBe(204);
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('limits one address, with the same answer', async () => {
    const app = createApp({ pingLimits: { perIpPerHour: 2, emailsPerDay: 20 } });
    for (let i = 0; i < 4; i++) expect((await ping(app)).status).toBe(204);
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('limits the emails of one day, from everyone together', async () => {
    const app = createApp({ pingLimits: { perIpPerHour: 100, emailsPerDay: 3 } });
    for (let i = 0; i < 6; i++) expect((await ping(app)).status).toBe(204);
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('tries once more when the provider is in trouble, and never fails the page', async () => {
    fetchMock.mockImplementationOnce(async () => answer(503));
    expect((await ping(createApp())).status).toBe(204);
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockReset().mockImplementation(async () => answer(401));
    expect((await ping(createApp())).status).toBe(204);
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('leaves the origin rule of the other routes alone', async () => {
    const res = await request(createApp()).post('/api/auth/login').set('Origin', 'https://portfolio.example').send({});
    expect(res.status).toBe(403);
  });
});

describe('PING_EMAIL', () => {
  const valid = { MONGO_URI: 'mongodb://localhost/x', REDIS_URL: 'redis://localhost', ENCRYPTION_KEY: 'a'.repeat(64) };
  it('is optional and must be an address', () => {
    expect(loadEnv(valid).PING_EMAIL).toBeUndefined();
    expect(loadEnv({ ...valid, PING_EMAIL: 'owner@example.com' }).PING_EMAIL).toBe('owner@example.com');
    expect(() => loadEnv({ ...valid, PING_EMAIL: 'nope' })).toThrow(/PING_EMAIL must be an email address/);
  });
});
