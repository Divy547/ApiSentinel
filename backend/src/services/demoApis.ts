import type { Rules } from './checkRules.js';

// The sample APIs the demo account watches. This server answers for them (routes/demo.route.ts), so the demo's
// checks, incidents and alerts are real ones. What an API answers depends only on the time, which is how the
// history made when the demo is set up matches what the checks record afterwards.

const MIN = 60_000;
const HOUR = 60 * MIN;

export interface DemoAnswer {
  status: number;
  body: { service: string; status: 'ok' | 'degraded' | 'error' };
  delayMs: number;
}

export interface DemoApi {
  key: string;
  name: string;
  intervalMin: 1 | 5;
  rules?: Rules;
  /** On the demo's public status page under this name; absent = not shown there. */
  publicName?: string;
  answer(at: number): DemoAnswer;
}

/** A repeatable number in [0, 1) for a name and a step. */
export function noise(key: string, step: number): number {
  let h = 2166136261 ^ step;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** True during one spell of `lengthMs` in every block of `everyMs`, at a different moment in each block. */
function inSpell(key: string, at: number, everyMs: number, lengthMs: number): boolean {
  const block = Math.floor(at / everyMs);
  const start = block * everyMs + noise(`${key}:spell`, block) * (everyMs - lengthMs);
  return at >= start && at < start + lengthMs;
}

const between = (key: string, at: number, low: number, high: number) =>
  Math.round(low + noise(key, Math.floor(at / MIN)) * (high - low));

const ok = (service: string, delayMs: number): DemoAnswer => ({ status: 200, body: { service, status: 'ok' }, delayMs });

export const DEMO_APIS: DemoApi[] = [
  {
    key: 'payments',
    name: 'Payments API',
    publicName: 'Payments',
    intervalMin: 1,
    rules: { expectedStatus: [200], maxResponseTimeMs: 3000 },
    answer: (at) =>
      inSpell('payments', at, 36 * HOUR, 11 * MIN)
        ? { status: 503, body: { service: 'payments', status: 'error' }, delayMs: 60 }
        : ok('payments', between('payments', at, 90, 190)),
  },
  {
    key: 'search',
    name: 'Product search',
    publicName: 'Search',
    intervalMin: 5,
    rules: { expectedStatus: [200], json: [{ path: 'status', mode: 'equals', value: 'ok' }] },
    // Answers 200 while it is not well, which only the JSON rule notices.
    answer: (at) =>
      inSpell('search', at, 72 * HOUR, 25 * MIN)
        ? { status: 200, body: { service: 'search', status: 'degraded' }, delayMs: 700 }
        : ok('search', between('search', at, 240, 430)),
  },
  {
    key: 'images',
    name: 'Image resizer',
    intervalMin: 5,
    answer: (at) =>
      ok('images', inSpell('images', at, 8 * HOUR, 50 * MIN) ? between('images', at, 2150, 2700) : between('images', at, 420, 780)),
  },
  {
    key: 'login',
    name: 'Customer login',
    publicName: 'Login',
    intervalMin: 5,
    answer: (at) => ok('login', between('login', at, 60, 130)),
  },
  {
    key: 'sandbox',
    name: 'Sandbox (breaks on purpose)',
    intervalMin: 5,
    answer: (at) =>
      inSpell('sandbox', at, 12 * HOUR, 4 * HOUR)
        ? { status: 500, body: { service: 'sandbox', status: 'error' }, delayMs: 40 }
        : ok('sandbox', between('sandbox', at, 110, 260)),
  },
];
