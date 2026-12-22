import { z } from 'zod';
import { parseEncryptionKey } from '../services/secrets.service.js';

const mongoUri = z
  .string({ error: 'MONGO_URI is required' })
  .trim()
  .refine((v) => /^mongodb(\+srv)?:\/\/.+/.test(v), {
    error: 'MONGO_URI must start with mongodb:// or mongodb+srv://',
  });

const redisUrl = z
  .string({ error: 'REDIS_URL is required' })
  .trim()
  .refine((v) => /^rediss?:\/\/.+/.test(v), {
    error: 'REDIS_URL must start with redis:// or rediss://',
  });

const encryptionKey = z
  .string({ error: 'ENCRYPTION_KEY is required' })
  .refine((v) => parseEncryptionKey(v) !== null, {
    error: 'ENCRYPTION_KEY must be 32 bytes as base64 or hex. Generate one with: openssl rand -base64 32',
  });

const flag = (name: string) =>
  z
    .enum(['true', 'false'], { error: `${name} must be "true" or "false"` })
    .default('true')
    .transform((v) => v === 'true');

const EMAIL_PROVIDERS = ['brevo', 'resend', 'log', 'none'] as const;

const schema = z.object({
  NODE_ENV: z.string().optional(),
  MONGO_URI: mongoUri,
  REDIS_URL: redisUrl,
  // Encrypts saved header values. Losing it makes them unreadable, so keep a copy somewhere safe.
  ENCRYPTION_KEY: encryptionKey,
  // One process can serve HTTP, run the check worker, or both.
  RUN_API: flag('RUN_API'),
  RUN_WORKER: flag('RUN_WORKER'),
  WORKER_CONCURRENCY: z.coerce
    .number({ error: 'WORKER_CONCURRENCY must be a number' })
    .int()
    .min(1)
    .max(100)
    .default(5),
  // Prefix for every Redis key. Change it to run two environments on one Redis.
  QUEUE_PREFIX: z.string().trim().min(1).default('apisentinel'),
  PORT: z.coerce
    .number({ error: 'PORT must be a number' })
    .int()
    .min(1)
    .max(65535)
    .default(3000),
  CLIENT_ORIGIN: z.string().trim().min(1).default('http://localhost:3000'),
  // How many reverse proxies sit in front of the API (Render adds one). It decides which
  // X-Forwarded-For entry is the client address, which the rate limits depend on.
  TRUST_PROXY: z.coerce
    .number({ error: 'TRUST_PROXY must be a number' })
    .int()
    .min(0)
    .max(5)
    .default(0),
  MAX_MONITORS_PER_USER: z.coerce
    .number({ error: 'MAX_MONITORS_PER_USER must be a number' })
    .int()
    .min(1)
    .default(10),
  // Where verification, reset and alert emails go. `log` prints them to the console (local
  // development only: the links in them are credentials); `none` sends nothing.
  // Unset means `log` outside production and `none` in production.
  EMAIL_PROVIDER: z.enum(EMAIL_PROVIDERS, { error: `EMAIL_PROVIDER must be one of: ${EMAIL_PROVIDERS.join(', ')}` }).optional(),
  EMAIL_API_KEY: z.string().trim().min(1).optional(),
  // The sender address, which the provider must have verified, for example alerts@example.com
  EMAIL_FROM: z.string().pipe(z.string().trim().pipe(z.email({ error: 'EMAIL_FROM must be an email address' }))).optional(),
  EMAIL_FROM_NAME: z.string().trim().min(1).default('API Sentinel'),
  // Alert emails one account may be sent in 24 hours, so one account cannot use up the provider's free quota.
  MAX_ALERT_EMAILS_PER_USER_PER_DAY: z.coerce
    .number({ error: 'MAX_ALERT_EMAILS_PER_USER_PER_DAY must be a number' })
    .int()
    .min(0)
    .default(20),
  // Gets a short email when a page that calls POST /api/public/ping is opened. Unset = that route does nothing.
  PING_EMAIL: z.string().pipe(z.string().trim().pipe(z.email({ error: 'PING_EMAIL must be an email address' }))).optional(),
  // Public address of the frontend, used in links inside emails. Defaults to the first CLIENT_ORIGIN.
  APP_URL: z.string().trim().url({ error: 'APP_URL must be a full URL such as https://app.example.com' }).optional(),
  // Where errors of this server are reported. Unset = they are only logged.
  SENTRY_DSN: z.url({ error: 'SENTRY_DSN must be the address Sentry shows for the project' }).optional(),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent'], { error: 'LOG_LEVEL must be debug, info, warn, error or silent' }).default('info'),
  // Public address of this API, for the read-only demo account: its monitors call sample APIs served here.
  // Render sets RENDER_EXTERNAL_URL by itself. Neither = no demo; "off" also removes an existing one.
  DEMO_URL: z.union([z.literal('off'), z.url({ protocol: /^https?$/ })], { error: 'DEMO_URL must be a full URL such as https://api.example.com, or "off"' }).optional(),
  RENDER_EXTERNAL_URL: z.string().optional(),
  // Raw check logs older than this many days are deleted by MongoDB once expiry is on (summaries last 90 days).
  LOG_RETENTION_DAYS: z.coerce
    .number({ error: 'LOG_RETENTION_DAYS must be a number' })
    .int()
    .min(2)
    .max(90)
    .default(7),
  // Create the expiry index at startup. It only does so when that deletes nothing that exists
  // already: a database with old logs needs `bun run migrate:enable-retention`, which makes a backup first.
  ENFORCE_LOG_RETENTION: z
    .enum(['true', 'false'], { error: 'ENFORCE_LOG_RETENTION must be "true" or "false"' })
    .default('false')
    .transform((v) => v === 'true'),
  ALLOW_PRIVATE_TARGETS: z
    .enum(['true', 'false'], { error: 'ALLOW_PRIVATE_TARGETS must be "true" or "false"' })
    .default('false')
    .transform((v) => v === 'true'),
});

export type Env = z.infer<typeof schema>;

const REFINED = schema
  .refine((e) => e.RUN_API || e.RUN_WORKER, {
    error: 'RUN_API and RUN_WORKER cannot both be false: the process would do nothing',
  })
  .refine((e) => !(e.NODE_ENV === 'production' && e.EMAIL_PROVIDER === 'log'), {
    error: 'EMAIL_PROVIDER=log is for local development only: the emails it prints hold login links',
    path: ['EMAIL_PROVIDER'],
  })
  .refine((e) => !['brevo', 'resend'].includes(e.EMAIL_PROVIDER ?? '') || (e.EMAIL_API_KEY && e.EMAIL_FROM), {
    error: 'EMAIL_PROVIDER brevo or resend needs EMAIL_API_KEY and EMAIL_FROM',
    path: ['EMAIL_API_KEY'],
  });

export class EnvError extends Error {}

/**
 * Validates the environment variables the backend needs. Throws an EnvError that
 * lists every problem at once, so a bad deploy is fixed in one round.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // An empty value (VAR=) counts as unset, so defaults apply.
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, v]) => v !== undefined && v !== '')
  );
  const result = REFINED.safeParse(cleaned);
  if (result.success) return result.data;

  const lines = result.error.issues.map((i) => `  - ${i.path.join('.') || 'env'}: ${i.message}`);
  throw new EnvError(
    `Invalid environment configuration:\n${lines.join('\n')}\nSee backend/.env.example.`
  );
}
