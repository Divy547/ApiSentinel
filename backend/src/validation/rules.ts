import { z } from 'zod';
import { MAX_BODY_CONTAINS, MAX_JSON_RULES, parsePath } from '../services/checkRules.js';

const jsonRule = z
  .object({
    path: z
      .string()
      .trim()
      .min(1, 'JSON path is required')
      .max(200)
      .refine((p) => parsePath(p) !== null, 'JSON path is not valid. Use a form like data.items[0].status'),
    mode: z.enum(['exists', 'equals'], { error: 'JSON rule mode must be "exists" or "equals"' }),
    value: z.json().optional(),
  })
  .refine((r) => r.mode !== 'equals' || r.value !== undefined, {
    error: 'A JSON "equals" rule needs a value',
    path: ['value'],
  })
  .transform((r) => (r.mode === 'exists' ? { path: r.path, mode: r.mode } : r));

const emptyToUndefined = (v: unknown) => (v === '' || v === null ? undefined : v);

export const rulesSchema = z.strictObject({
  expectedStatus: z
    .preprocess(
      emptyToUndefined,
      z.array(z.int('Status codes must be whole numbers').min(100).max(599)).max(10).optional()
    )
    .transform((v) => (v && v.length > 0 ? [...new Set(v)] : undefined)),
  maxResponseTimeMs: z.preprocess(
    emptyToUndefined,
    z.int('Maximum response time must be a whole number').min(1).max(60_000).optional()
  ),
  bodyContains: z.preprocess(emptyToUndefined, z.string().max(MAX_BODY_CONTAINS).optional()),
  json: z
    .preprocess(emptyToUndefined, z.array(jsonRule).max(MAX_JSON_RULES, `At most ${MAX_JSON_RULES} JSON rules`).optional())
    .transform((v) => (v && v.length > 0 ? v : undefined)),
});

export type CleanRules = z.infer<typeof rulesSchema>;

/** Validates the `rules` a client sent. Returns cleaned rules, or the first problem as a message. */
export function parseRules(input: unknown): { ok: true; rules: CleanRules } | { ok: false; message: string } {
  const parsed = rulesSchema.safeParse(input ?? {});
  if (parsed.success) return { ok: true, rules: parsed.data };
  const issue = parsed.error.issues[0];
  const where = issue?.path.length ? `rules.${issue.path.join('.')}: ` : '';
  return { ok: false, message: `${where}${issue?.message ?? 'Invalid rules'}` };
}
