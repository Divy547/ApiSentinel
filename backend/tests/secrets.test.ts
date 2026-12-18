import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  decryptHeaders,
  fillMaskedHeaders,
  MASK,
  prepareHeadersForSave,
  serializeConfig,
} from '../src/services/configSecrets.js';
import { decryptValue, encryptValue, isEncrypted, parseEncryptionKey, SecretsError } from '../src/services/secrets.service.js';

afterEach(() => vi.unstubAllEnvs());

describe('encryptValue and decryptValue', () => {
  it('round-trips text, including empty and non-ASCII', () => {
    for (const text of ['Bearer abc.def', '', 'päss wörd ✓', 'x'.repeat(4000)]) {
      expect(decryptValue(encryptValue(text, 'cfg1'), 'cfg1')).toBe(text);
    }
  });

  it('never stores the plaintext and uses a fresh IV each time', () => {
    const a = encryptValue('s3cret-token', 'cfg1');
    const b = encryptValue('s3cret-token', 'cfg1');
    expect(a).toMatch(/^enc:v1:[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(a).not.toContain('s3cret-token');
    expect(a).not.toBe(b);
    expect(isEncrypted(a)).toBe(true);
    expect(isEncrypted('s3cret-token')).toBe(false);
  });

  it('rejects a value that belongs to another monitor', () => {
    const stored = encryptValue('token', 'cfg1');
    expect(() => decryptValue(stored, 'cfg2')).toThrow(SecretsError);
  });

  it('rejects changed ciphertext, a changed tag, and a malformed value', () => {
    const stored = encryptValue('token', 'cfg1');
    const [iv, tag, data] = stored.slice('enc:v1:'.length).split('.') as [string, string, string];
    const flip = (s: string) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1);
    expect(() => decryptValue(`enc:v1:${iv}.${tag}.${flip(data)}`, 'cfg1')).toThrow(SecretsError);
    expect(() => decryptValue(`enc:v1:${iv}.${flip(tag)}.${data}`, 'cfg1')).toThrow(SecretsError);
    expect(() => decryptValue('enc:v1:onlyone', 'cfg1')).toThrow(/malformed/);
  });

  it('cannot be read with another key', () => {
    const stored = encryptValue('token', 'cfg1');
    vi.stubEnv('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
    expect(() => decryptValue(stored, 'cfg1')).toThrow(/Could not decrypt/);
  });

  it('returns a value saved before encryption existed as it is', () => {
    expect(decryptValue('plain-legacy', 'cfg1')).toBe('plain-legacy');
  });

  it('fails clearly without a usable key', () => {
    vi.stubEnv('ENCRYPTION_KEY', '');
    expect(() => encryptValue('x', 'c')).toThrow(/not set/);
    vi.stubEnv('ENCRYPTION_KEY', 'nope');
    expect(() => encryptValue('x', 'c')).toThrow(/32 bytes/);
  });

  it('parses base64, base64url and hex keys of 32 bytes only', () => {
    const key = randomBytes(32);
    expect(parseEncryptionKey(key.toString('base64'))?.equals(key)).toBe(true);
    expect(parseEncryptionKey(key.toString('hex'))?.equals(key)).toBe(true);
    expect(parseEncryptionKey(randomBytes(31).toString('base64'))).toBeNull();
    expect(parseEncryptionKey(randomBytes(33).toString('hex'))).toBeNull();
    expect(parseEncryptionKey('')).toBeNull();
  });
});

describe('prepareHeadersForSave', () => {
  it('encrypts every value and keeps the names', () => {
    const result = prepareHeadersForSave({ Authorization: 'Bearer x', 'X-Key': 'k' }, undefined, 'cfg1');
    expect(result.ok).toBe(true);
    const headers = (result as any).headers as Record<string, string>;
    expect(Object.keys(headers)).toEqual(['Authorization', 'X-Key']);
    expect(Object.values(headers).every(isEncrypted)).toBe(true);
    expect(decryptHeaders(headers, 'cfg1')).toEqual({ Authorization: 'Bearer x', 'X-Key': 'k' });
  });

  it('keeps a saved value when the mask is sent, replaces one that is typed, and drops one that is missing', () => {
    const saved = (prepareHeadersForSave({ A: 'old-a', B: 'old-b', C: 'old-c' }, undefined, 'cfg1') as any).headers;
    const next = prepareHeadersForSave({ A: MASK, B: 'new-b' }, saved, 'cfg1') as any;
    expect(decryptHeaders(next.headers, 'cfg1')).toEqual({ A: 'old-a', B: 'new-b' });
  });

  it('keeps a saved value that was stored as plaintext, and encrypts it', () => {
    const next = prepareHeadersForSave({ A: MASK }, { A: 'legacy' }, 'cfg1') as any;
    expect(isEncrypted(next.headers.A)).toBe(true);
    expect(decryptHeaders(next.headers, 'cfg1')).toEqual({ A: 'legacy' });
  });

  it('works with a Mongoose Map as the saved headers', () => {
    const saved = (prepareHeadersForSave({ A: 'old' }, undefined, 'cfg1') as any).headers;
    const next = prepareHeadersForSave({ A: MASK }, new Map(Object.entries(saved)), 'cfg1') as any;
    expect(decryptHeaders(next.headers, 'cfg1')).toEqual({ A: 'old' });
  });

  it.each([
    ['a mask with nothing saved', { A: MASK }],
    ['a non-text value', { A: 5 }],
    ['an invalid name', { 'bad name': 'x' }],
    ['a dotted name', { 'a.b': 'x' }],
    ['a name starting with $', { $set: 'x' }],
    ['an over-long value', { A: 'x'.repeat(4097) }],
    ['an array', ['x']],
    ['a string', 'x'],
    ['too many headers', Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`H${i}`, 'v']))],
  ])('rejects %s', (_label, input) => {
    const result = prepareHeadersForSave(input, undefined, 'cfg1');
    expect(result.ok).toBe(false);
    expect((result as any).message).toBeTruthy();
  });

  it('treats null and undefined as no headers', () => {
    expect(prepareHeadersForSave(null, undefined, 'c')).toEqual({ ok: true, headers: {} });
    expect(prepareHeadersForSave(undefined, undefined, 'c')).toEqual({ ok: true, headers: {} });
  });
});

describe('fillMaskedHeaders and serializeConfig', () => {
  it('fills masked values from the saved ones, and refuses an unknown masked name', () => {
    const saved = (prepareHeadersForSave({ A: 'secret-a' }, undefined, 'cfg1') as any).headers;
    expect(fillMaskedHeaders({ A: MASK, B: 'typed' }, saved, 'cfg1')).toEqual({ A: 'secret-a', B: 'typed' });
    expect(fillMaskedHeaders({ Z: MASK }, saved, 'cfg1')).toBeNull();
  });

  it('masks every value for plain objects and for documents with a toObject', () => {
    const plain = serializeConfig({ name: 'n', headers: { A: 'enc:v1:x.y.z', B: 'legacy-plain' } });
    expect(plain.headers).toEqual({ A: MASK, B: MASK });
    const mapLike = serializeConfig({ toObject: () => ({ name: 'n', headers: new Map([['A', 'secret']]) }) });
    expect(mapLike.headers).toEqual({ A: MASK });
    expect(serializeConfig({ name: 'n' }).headers).toEqual({});
  });
});
