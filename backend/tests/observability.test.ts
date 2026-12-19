import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { errorHandler } from '../src/middlewares/errorHandler.js';
import { requestLog } from '../src/middlewares/requestLog.js';
import { shouldSend } from '../src/utils/errorTracking.js';
import { log } from '../src/utils/logger.js';
import { redact } from '../src/utils/redact.js';

let lines: string[];
beforeEach(() => {
  lines = [];
  vi.stubEnv('LOG_LEVEL', 'info');
  vi.stubEnv('NODE_ENV', 'production');
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation((line: string) => void lines.push(line));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('logs', () => {
  it('are one JSON line in production, with the stack for errors only', () => {
    log.info('Worker started', { concurrency: 5 });
    log.warn('Redis error', { err: new Error('ECONNREFUSED') });
    log.error('Rollup failed', { err: new TypeError('x is undefined') });
    const [info, warn, error] = lines.map((l) => JSON.parse(l));
    expect(info).toMatchObject({ level: 'info', msg: 'Worker started', concurrency: 5 });
    expect(warn).toMatchObject({ level: 'warn', error: 'ECONNREFUSED' });
    expect(warn.stack).toBeUndefined();
    expect(error).toMatchObject({ level: 'error', error: 'x is undefined', errorName: 'TypeError' });
    expect(error.stack).toContain('observability.test');
  });

  it('are plain text in development, and respect LOG_LEVEL', () => {
    vi.stubEnv('NODE_ENV', 'development');
    log.info('Server running', { port: 3001 });
    vi.stubEnv('LOG_LEVEL', 'error');
    log.warn('not shown');
    expect(lines).toEqual(['Server running port=3001']);
  });

  it('hide addresses, connection strings and emails in error text', () => {
    expect(redact('connect mongodb+srv://me:secret@cluster.example.net/db failed')).toBe('connect mongodb+srv://[hidden] failed');
    expect(redact('GET https://me:pw@api.example.com/v1/pay?token=abc timed out')).toBe('GET https://api.example.com timed out');
    expect(redact('dup key: { email: "ada@example.com" }')).toBe('dup key: { email: "[email]" }');
  });
});

describe('request log', () => {
  it('has an id the caller also gets, and never the query string', async () => {
    const res = await request(createApp()).get('/api/events/stream?ticket=very-secret-ticket');
    const line = JSON.parse(lines.find((l) => l.includes('"request"'))!);
    expect(line).toMatchObject({ method: 'GET', path: '/api/events/stream', status: res.status, requestId: res.headers['x-request-id'] });
    expect(lines.join()).not.toContain('very-secret-ticket');
  });

  it('leaves out health checks and the sample APIs', async () => {
    const app = createApp();
    await request(app).get('/health');
    await request(app).get('/api/demo/apis/nope');
    expect(lines).toEqual([]);
  });

  it('ties an unexpected error to its request, without telling the caller what happened', async () => {
    const app = express();
    app.use(requestLog);
    app.get('/boom/:id', () => {
      throw new Error('cannot reach mongodb://u:p@db/x');
    });
    app.use(errorHandler);
    const res = await request(app).get('/boom/7?key=hidden');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Internal server error' });
    const error = JSON.parse(lines.find((l) => l.includes('Request failed'))!);
    expect(error).toMatchObject({ requestId: res.headers['x-request-id'], route: '/boom/:id', error: 'cannot reach mongodb://[hidden]' });
    expect(lines.join()).not.toMatch(/hidden\?|key=hidden|u:p@/);
  });
});

describe('error tracking', () => {
  it('sends the same error once per ten minutes', () => {
    const now = Date.now();
    expect(shouldSend('Rollup failed|timeout', now)).toBe(true);
    expect(shouldSend('Rollup failed|timeout', now + 60_000)).toBe(false);
    expect(shouldSend('Rollup failed|other', now + 60_000)).toBe(true);
    expect(shouldSend('Rollup failed|timeout', now + 11 * 60_000)).toBe(true);
  });

  it('sends the error and nothing about the request, the machine or the person', async () => {
    const bodies: string[] = [];
    const { createServer } = await import('node:http');
    const { gunzipSync } = await import('node:zlib');
    const server = createServer((req, res) => {
      const parts: Buffer[] = [];
      req.on('data', (c) => parts.push(c)).on('end', () => {
        const raw = Buffer.concat(parts);
        bodies.push((req.headers['content-encoding'] === 'gzip' ? gunzipSync(raw) : raw).toString());
        res.end('{}');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as import('node:net').AddressInfo;
    const { initErrorTracking, reportError, flushErrors } = await import('../src/utils/errorTracking.js');
    await initErrorTracking(`http://public@127.0.0.1:${port}/1`);
    reportError('Check job failed', new Error('no answer from https://api.example.com/pay?token=s3cret for ada@example.com'), { monitorId: 'abc' });
    await flushErrors();
    server.close();
    const sent = bodies.join('\n');
    expect(sent).toContain('no answer from https://api.example.com for [email]');
    expect(sent).toContain('"monitorId":"abc"');
    expect(sent).not.toMatch(/s3cret|ada@example|server_name|"request"|breadcrumbs/);
    expect(sent).not.toContain((await import('node:os')).hostname());
  });
});
