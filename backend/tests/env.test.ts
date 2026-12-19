import { describe, expect, it } from 'vitest';
import { EnvError, loadEnv } from '../src/config/env.js';

const KEY = 'dGVzdC1rZXktZm9yLXRlc3RzLW9ubHktMzItYnl0ZXM=';
const valid = { MONGO_URI: 'mongodb://localhost:27017/apisentinel', REDIS_URL: 'redis://localhost:6379', ENCRYPTION_KEY: KEY };

describe('loadEnv', () => {
  it('applies defaults when only MONGO_URI is set', () => {
    expect(loadEnv(valid)).toEqual({
      MONGO_URI: valid.MONGO_URI,
      REDIS_URL: valid.REDIS_URL,
      ENCRYPTION_KEY: KEY,
      RUN_API: true,
      RUN_WORKER: true,
      WORKER_CONCURRENCY: 5,
      QUEUE_PREFIX: 'apisentinel',
      PORT: 3000,
      CLIENT_ORIGIN: 'http://localhost:3000',
      ALLOW_PRIVATE_TARGETS: false,
      TRUST_PROXY: 0,
      MAX_MONITORS_PER_USER: 10,
      EMAIL_FROM_NAME: 'API Sentinel',
      MAX_ALERT_EMAILS_PER_USER_PER_DAY: 20,
      LOG_RETENTION_DAYS: 7,
      ENFORCE_LOG_RETENTION: false,
      LOG_LEVEL: 'info',
    });
  });

  it('checks the demo, error tracking and log settings', () => {
    expect(loadEnv({ ...valid, DEMO_URL: 'off', SENTRY_DSN: 'https://key@o1.ingest.sentry.io/2', LOG_LEVEL: 'warn' })).toMatchObject({ DEMO_URL: 'off', LOG_LEVEL: 'warn' });
    expect(() => loadEnv({ ...valid, DEMO_URL: 'api.example.com' })).toThrow(/DEMO_URL/);
    expect(() => loadEnv({ ...valid, SENTRY_DSN: 'key' })).toThrow(/SENTRY_DSN/);
    expect(() => loadEnv({ ...valid, LOG_LEVEL: 'loud' })).toThrow(/LOG_LEVEL/);
  });

  it('checks the log retention settings', () => {
    expect(loadEnv({ ...valid, LOG_RETENTION_DAYS: '14', ENFORCE_LOG_RETENTION: 'true' })).toMatchObject({
      LOG_RETENTION_DAYS: 14,
      ENFORCE_LOG_RETENTION: true,
    });
    expect(() => loadEnv({ ...valid, LOG_RETENTION_DAYS: '1' })).toThrow(/LOG_RETENTION_DAYS/);
    expect(() => loadEnv({ ...valid, ENFORCE_LOG_RETENTION: 'yes' })).toThrow(/ENFORCE_LOG_RETENTION/);
  });

  describe('email settings', () => {
    it('accepts brevo with a key and a sender', () => {
      const env = loadEnv({ ...valid, EMAIL_PROVIDER: 'brevo', EMAIL_API_KEY: 'k', EMAIL_FROM: 'alerts@example.com' });
      expect(env.EMAIL_PROVIDER).toBe('brevo');
    });

    it('requires a key and a sender for brevo and resend', () => {
      expect(() => loadEnv({ ...valid, EMAIL_PROVIDER: 'brevo' })).toThrow(/needs EMAIL_API_KEY and EMAIL_FROM/);
      expect(() => loadEnv({ ...valid, EMAIL_PROVIDER: 'resend', EMAIL_API_KEY: 'k' })).toThrow(/needs EMAIL_API_KEY and EMAIL_FROM/);
    });

    it('refuses the console provider in production, where its emails would leak login links into logs', () => {
      expect(() => loadEnv({ ...valid, NODE_ENV: 'production', EMAIL_PROVIDER: 'log' })).toThrow(/local development only/);
      expect(() => loadEnv({ ...valid, EMAIL_PROVIDER: 'log' })).not.toThrow();
    });

    it('rejects an unknown provider and a bad sender address', () => {
      expect(() => loadEnv({ ...valid, EMAIL_PROVIDER: 'smtp' })).toThrow(/EMAIL_PROVIDER must be one of/);
      expect(() => loadEnv({ ...valid, EMAIL_PROVIDER: 'none', EMAIL_FROM: 'nope' })).toThrow(/EMAIL_FROM/);
    });
  });

  it('parses PORT as a number and ALLOW_PRIVATE_TARGETS as a boolean', () => {
    const env = loadEnv({ ...valid, PORT: '3001', ALLOW_PRIVATE_TARGETS: 'true' });
    expect(env.PORT).toBe(3001);
    expect(env.ALLOW_PRIVATE_TARGETS).toBe(true);
  });

  it('accepts a mongodb+srv URI', () => {
    expect(() => loadEnv({ ...valid, MONGO_URI: 'mongodb+srv://u:p@cluster.example.net/db' })).not.toThrow();
  });

  it('names MONGO_URI when it is missing', () => {
    expect(() => loadEnv({})).toThrow(EnvError);
    expect(() => loadEnv({})).toThrow(/MONGO_URI is required/);
  });

  it('treats an empty value as unset', () => {
    expect(() => loadEnv({ ...valid, MONGO_URI: '' })).toThrow(/MONGO_URI/);
    expect(loadEnv({ ...valid, PORT: '' }).PORT).toBe(3000);
  });

  it('rejects a MONGO_URI with the wrong scheme', () => {
    expect(() => loadEnv({ ...valid, MONGO_URI: 'postgres://localhost/db' })).toThrow(/must start with mongodb/);
  });

  it('rejects a bad PORT and a bad ALLOW_PRIVATE_TARGETS', () => {
    expect(() => loadEnv({ ...valid, PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadEnv({ ...valid, PORT: '70000' })).toThrow(/PORT/);
    expect(() => loadEnv({ ...valid, ALLOW_PRIVATE_TARGETS: 'yes' })).toThrow(/ALLOW_PRIVATE_TARGETS/);
  });

  it('requires a Redis URL with the right scheme', () => {
    expect(() => loadEnv({ MONGO_URI: valid.MONGO_URI })).toThrow(/REDIS_URL is required/);
    expect(() => loadEnv({ ...valid, REDIS_URL: 'http://localhost' })).toThrow(/must start with redis/);
    expect(() => loadEnv({ ...valid, REDIS_URL: 'rediss://default:pw@host:6380' })).not.toThrow();
  });

  it('requires a 32-byte ENCRYPTION_KEY, as base64 or hex', () => {
    const { ENCRYPTION_KEY: _omit, ...withoutKey } = valid;
    expect(() => loadEnv(withoutKey)).toThrow(/ENCRYPTION_KEY is required/);
    expect(() => loadEnv({ ...valid, ENCRYPTION_KEY: 'too-short' })).toThrow(/32 bytes/);
    expect(() => loadEnv({ ...valid, ENCRYPTION_KEY: Buffer.alloc(16).toString('base64') })).toThrow(/32 bytes/);
    expect(() => loadEnv({ ...valid, ENCRYPTION_KEY: 'ab'.repeat(32) })).not.toThrow();
    expect(() => loadEnv({ ...valid, ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64') })).not.toThrow();
  });

  it('lets the API and worker run together or apart, but not neither', () => {
    expect(loadEnv({ ...valid, RUN_WORKER: 'false' })).toMatchObject({ RUN_API: true, RUN_WORKER: false });
    expect(loadEnv({ ...valid, RUN_API: 'false' })).toMatchObject({ RUN_API: false, RUN_WORKER: true });
    expect(() => loadEnv({ ...valid, RUN_API: 'false', RUN_WORKER: 'false' })).toThrow(/cannot both be false/);
    expect(() => loadEnv({ ...valid, RUN_API: 'maybe' })).toThrow(/RUN_API/);
  });

  it('rejects a bad WORKER_CONCURRENCY', () => {
    expect(() => loadEnv({ ...valid, WORKER_CONCURRENCY: '0' })).toThrow(/WORKER_CONCURRENCY/);
    expect(loadEnv({ ...valid, WORKER_CONCURRENCY: '10' }).WORKER_CONCURRENCY).toBe(10);
  });

  it('lists every problem at once', () => {
    let message = '';
    try {
      loadEnv({ PORT: 'abc' });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/MONGO_URI/);
    expect(message).toMatch(/PORT/);
  });
});
