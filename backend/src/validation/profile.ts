import { z } from 'zod';

// Control characters, line separators and the characters that flip text direction: none belong in a name,
// and they could make it read as something else in an email or on screen.
const UNSAFE_IN_NAME = /[\p{Cc}\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;

export const profileName = z
  .string({ error: 'Enter your name' })
  .trim()
  .min(1, 'Enter your name')
  .max(80, 'Name must be at most 80 characters')
  .refine((name) => !UNSAFE_IN_NAME.test(name), 'Name contains characters that are not allowed');

/** True for an IANA time zone name this server knows, for example Asia/Kolkata. Plain offsets are not names. */
export function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const profileTimeZone = z.string({ error: 'Choose a time zone' }).refine(isTimeZone, 'Choose a time zone from the list');
