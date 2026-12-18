import { decryptValue, encryptValue } from './secrets.service.js';

/** What the API shows in place of a saved header value. Sending it back means "keep the saved value". */
export const MASK = '********';

const MAX_HEADERS = 20;
const MAX_VALUE_LENGTH = 4096;
// Header names are tokens. Dots and a leading $ are excluded because MongoDB map keys cannot have them.
const HEADER_NAME = /^[!#%&'*+^_`|~0-9A-Za-z-]+$/;

type Stored = Map<string, string> | Record<string, string> | null | undefined;

function entries(stored: Stored): [string, string][] {
  if (!stored) return [];
  return stored instanceof Map ? [...stored.entries()] : Object.entries(stored);
}

export type HeadersResult = { ok: true; headers: Record<string, string> } | { ok: false; message: string };

/**
 * Turns the headers a client sent into what is stored: every value encrypted. A value equal
 * to MASK keeps the value already saved under that name, so an edit that does not touch a
 * secret does not need to know it. Names that are no longer sent are removed.
 */
export function prepareHeadersForSave(input: unknown, existing: Stored, configId: string): HeadersResult {
  if (input === null || input === undefined) return { ok: true, headers: {} };
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, message: 'headers must be an object of names and values' };
  }
  const sent = Object.entries(input as Record<string, unknown>);
  if (sent.length > MAX_HEADERS) return { ok: false, message: `At most ${MAX_HEADERS} headers` };

  const saved = new Map(entries(existing));
  const headers: Record<string, string> = {};
  for (const [name, value] of sent) {
    if (!HEADER_NAME.test(name)) return { ok: false, message: `Invalid header name: ${name.slice(0, 50)}` };
    if (typeof value !== 'string') return { ok: false, message: `Header ${name} must have a text value` };
    if (value.length > MAX_VALUE_LENGTH) return { ok: false, message: `Header ${name} is too long` };

    if (value === MASK) {
      const kept = saved.get(name);
      if (kept === undefined) return { ok: false, message: `Header ${name} has no saved value to keep` };
      // Re-encrypt rather than copy, so a legacy plaintext value is protected by the edit too.
      headers[name] = encryptValue(decryptValue(kept, configId), configId);
    } else {
      headers[name] = encryptValue(value, configId);
    }
  }
  return { ok: true, headers };
}

/** The header values to send in a request: decrypted. */
export function decryptHeaders(stored: Stored, configId: string): Record<string, string> {
  return Object.fromEntries(entries(stored).map(([name, value]) => [name, decryptValue(value, configId)]));
}

/** Substitutes saved values for MASK entries, for "Test now" on a monitor that already exists. */
export function fillMaskedHeaders(sent: Record<string, string>, stored: Stored, configId: string): Record<string, string> | null {
  const saved = new Map(entries(stored));
  const filled: Record<string, string> = {};
  for (const [name, value] of Object.entries(sent)) {
    if (value === MASK) {
      const kept = saved.get(name);
      if (kept === undefined) return null;
      filled[name] = decryptValue(kept, configId);
    } else {
      filled[name] = value;
    }
  }
  return filled;
}

/**
 * The form of a monitor that is safe to return: header names are kept, every value is MASK.
 * Works for Mongoose documents and for plain objects (aggregate results).
 */
export function serializeConfig<T extends object>(doc: T): Omit<T, 'headers'> & { headers: Record<string, string> } {
  const plain: any = typeof (doc as any).toObject === 'function'
    ? (doc as any).toObject({ flattenMaps: true })
    : { ...doc };
  plain.headers = Object.fromEntries(entries(plain.headers).map(([name]) => [name, MASK]));
  delete plain.sslWarnedLevel; // internal bookkeeping
  return plain;
}
