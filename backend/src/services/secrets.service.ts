import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Stored values look like  enc:v1:<iv>.<auth tag>.<ciphertext>  (each part base64url).
// The "v1" leaves room to change the scheme or rotate keys later.
const PREFIX = 'enc:v1:';
const ALGORITHM = 'aes-256-gcm';

export class SecretsError extends Error {}

let cached: { raw: string; key: Buffer } | undefined;

/** Parses a 32-byte key written as base64 or as 64 hex characters. Returns null if it is neither. */
export function parseEncryptionKey(raw: string): Buffer | null {
  const text = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(text)) return Buffer.from(text, 'hex');
  if (/^[A-Za-z0-9+/_-]{43}=?$/.test(text)) {
    const key = Buffer.from(text, 'base64');
    return key.length === 32 ? key : null;
  }
  return null;
}

function getKey(): Buffer {
  const raw = process.env.ENCRYPTION_KEY;
  if (!raw) throw new SecretsError('ENCRYPTION_KEY is not set');
  if (cached?.raw !== raw) {
    const key = parseEncryptionKey(raw);
    if (!key) throw new SecretsError('ENCRYPTION_KEY must be 32 bytes, written as base64 or hex');
    cached = { raw, key };
  }
  return cached.key;
}

export function isEncrypted(value: string): boolean {
  return value.startsWith(PREFIX);
}

/**
 * Encrypts a value with AES-256-GCM. `context` (the id of the monitor the value belongs to)
 * is authenticated but not stored, so a ciphertext copied onto another monitor will not decrypt.
 */
export function encryptValue(plain: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, getKey(), iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const parts = [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url'));
  return PREFIX + parts.join('.');
}

/**
 * Decrypts a stored value. A value without the prefix is plaintext saved before encryption
 * existed (until the migration has run), and is returned as it is.
 */
export function decryptValue(stored: string, context: string): string {
  if (!isEncrypted(stored)) return stored;
  const parts = stored.slice(PREFIX.length).split('.');
  if (parts.length !== 3) throw new SecretsError('Stored secret is malformed');
  const [iv, tag, data] = parts.map((p) => Buffer.from(p, 'base64url')) as [Buffer, Buffer, Buffer];
  try {
    const decipher = createDecipheriv(ALGORITHM, getKey(), iv);
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch (err) {
    if (err instanceof SecretsError) throw err;
    // Wrong key, changed data, or a value that belongs to a different monitor.
    throw new SecretsError('Could not decrypt a stored secret (wrong ENCRYPTION_KEY, or the data was changed)');
  }
}
