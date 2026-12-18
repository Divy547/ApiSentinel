import { describe, expect, it } from 'vitest';
import { EnvError, loadEnv } from '../src/config/env.js';

const valid = { MONGO_URI: 'mongodb://localhost:27017/apisentinel' };

describe('loadEnv', () => {
  it('applies defaults when only MONGO_URI is set', () => {
    expect(loadEnv(valid)).toEqual({
      MONGO_URI: valid.MONGO_URI,
      PORT: 3000,
      CLIENT_ORIGIN: 'http://localhost:3000',
      ALLOW_PRIVATE_TARGETS: false,
      TRUST_PROXY: 0,
      MAX_MONITORS_PER_USER: 10,
    });
  });

  it('parses PORT as a number and ALLOW_PRIVATE_TARGETS as a boolean', () => {
    const env = loadEnv({ ...valid, PORT: '3001', ALLOW_PRIVATE_TARGETS: 'true' });
    expect(env.PORT).toBe(3001);
    expect(env.ALLOW_PRIVATE_TARGETS).toBe(true);
  });

  it('accepts a mongodb+srv URI', () => {
    expect(() => loadEnv({ MONGO_URI: 'mongodb+srv://u:p@cluster.example.net/db' })).not.toThrow();
  });

  it('names MONGO_URI when it is missing', () => {
    expect(() => loadEnv({})).toThrow(EnvError);
    expect(() => loadEnv({})).toThrow(/MONGO_URI is required/);
  });

  it('treats an empty value as unset', () => {
    expect(() => loadEnv({ MONGO_URI: '' })).toThrow(/MONGO_URI/);
    expect(loadEnv({ ...valid, PORT: '' }).PORT).toBe(3000);
  });

  it('rejects a MONGO_URI with the wrong scheme', () => {
    expect(() => loadEnv({ MONGO_URI: 'postgres://localhost/db' })).toThrow(/must start with mongodb/);
  });

  it('rejects a bad PORT and a bad ALLOW_PRIVATE_TARGETS', () => {
    expect(() => loadEnv({ ...valid, PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadEnv({ ...valid, PORT: '70000' })).toThrow(/PORT/);
    expect(() => loadEnv({ ...valid, ALLOW_PRIVATE_TARGETS: 'yes' })).toThrow(/ALLOW_PRIVATE_TARGETS/);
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
