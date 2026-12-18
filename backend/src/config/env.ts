import { z } from 'zod';

const mongoUri = z
  .string({ error: 'MONGO_URI is required' })
  .trim()
  .refine((v) => /^mongodb(\+srv)?:\/\/.+/.test(v), {
    error: 'MONGO_URI must start with mongodb:// or mongodb+srv://',
  });

const schema = z.object({
  MONGO_URI: mongoUri,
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
  ALLOW_PRIVATE_TARGETS: z
    .enum(['true', 'false'], { error: 'ALLOW_PRIVATE_TARGETS must be "true" or "false"' })
    .default('false')
    .transform((v) => v === 'true'),
});

export type Env = z.infer<typeof schema>;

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
  const result = schema.safeParse(cleaned);
  if (result.success) return result.data;

  const lines = result.error.issues.map((i) => `  - ${i.path.join('.') || 'env'}: ${i.message}`);
  throw new EnvError(
    `Invalid environment configuration:\n${lines.join('\n')}\nSee backend/.env.example.`
  );
}
