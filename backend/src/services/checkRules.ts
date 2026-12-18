/** Up means any HTTP answer below 500, so 401 and 404 count as up. 5xx and no answer are down. */
export function isUpStatus(statusCode: number | null | undefined): boolean {
  return typeof statusCode === 'number' && statusCode >= 200 && statusCode < 500;
}

/** The checks a monitor can require, on top of getting any answer at all. */
export interface Rules {
  /** Allowed status codes. When set, replaces the default "200-499 is up" rule. */
  expectedStatus?: number[];
  /** The check fails if the answer takes longer than this. */
  maxResponseTimeMs?: number;
  /** The body must contain this text (case-sensitive). */
  bodyContains?: string;
  /** Conditions on values inside a JSON body. */
  json?: JsonRule[];
}

export interface JsonRule {
  /** For example `status`, `$.data.items[0].id` or `a["b-c"]`. */
  path: string;
  mode: 'exists' | 'equals';
  /** The JSON value that `equals` compares against. */
  value?: unknown;
}

export interface RuleFailure {
  rule: 'status' | 'responseTime' | 'bodyContains' | 'json';
  expected: string;
  actual: string;
  message: string;
}

export interface Observed {
  statusCode: number | null;
  responseTime: number;
  rawBody: string;
  bodyTruncated: boolean;
}

export interface Evaluation {
  passed: boolean;
  failures: RuleFailure[];
}

export const MAX_JSON_RULES = 5;
export const MAX_BODY_CONTAINS = 200;
const SHOWN = 200; // how much of a value is kept in a failure record

function show(value: unknown): string {
  const text = typeof value === 'string' ? value : value === undefined ? 'undefined' : JSON.stringify(value);
  return text.length > SHOWN ? `${text.slice(0, SHOWN)}…` : text;
}

/** Splits `a.b[0]["c-d"]` into ['a','b',0,'c-d']. Returns null for a path that cannot be read. */
export function parsePath(path: string): (string | number)[] | null {
  let rest = path.trim();
  if (rest.startsWith('$')) rest = rest.slice(1);
  if (rest.startsWith('.')) rest = rest.slice(1);
  if (rest === '') return [];

  const parts: (string | number)[] = [];
  const token = /^(?:\.?([A-Za-z0-9_$-]+)|\[(\d+)\]|\[(?:"([^"]*)"|'([^']*)')\])/;
  while (rest.length > 0) {
    const m = token.exec(rest);
    if (!m) return null;
    if (m[1] !== undefined) parts.push(m[1]);
    else if (m[2] !== undefined) parts.push(Number(m[2]));
    else parts.push(m[3] ?? m[4] ?? '');
    rest = rest.slice(m[0].length);
  }
  return parts;
}

/** Looks a path up in parsed JSON. `found` is false when any step is missing. */
export function readPath(root: unknown, path: string): { found: boolean; value?: unknown } {
  const parts = parsePath(path);
  if (!parts) return { found: false };
  let current: unknown = root;
  for (const part of parts) {
    if (current === null || typeof current !== 'object') return { found: false };
    if (typeof part === 'number' ? !Array.isArray(current) : Array.isArray(current)) return { found: false };
    if (!Object.hasOwn(current, part)) return { found: false };
    current = (current as Record<string | number, unknown>)[part];
  }
  return { found: true, value: current };
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Applies a monitor's rules to what one check observed. With no rules, a check passes when
 * the status is 200-499. Rules that need the body are reported as failed, not skipped,
 * when the body was cut off or is not JSON, because the result could not be confirmed.
 */
export function evaluateRules(observed: Observed, rules: Rules | null | undefined): Evaluation {
  const failures: RuleFailure[] = [];
  const { statusCode, responseTime } = observed;

  const expected = rules?.expectedStatus ?? [];
  if (expected.length > 0) {
    if (statusCode === null || !expected.includes(statusCode)) {
      failures.push({
        rule: 'status',
        expected: expected.join(', '),
        actual: String(statusCode),
        message: `Expected status ${expected.join(' or ')}, got ${statusCode}`,
      });
    }
  } else if (!isUpStatus(statusCode)) {
    failures.push({
      rule: 'status',
      expected: '200-499',
      actual: String(statusCode),
      message: `Status ${statusCode} counts as down`,
    });
  }

  if (typeof rules?.maxResponseTimeMs === 'number' && responseTime > rules.maxResponseTimeMs) {
    failures.push({
      rule: 'responseTime',
      expected: `at most ${rules.maxResponseTimeMs} ms`,
      actual: `${responseTime} ms`,
      message: `Response took ${responseTime} ms, the limit is ${rules.maxResponseTimeMs} ms`,
    });
  }

  if (rules?.bodyContains) {
    if (!observed.rawBody.includes(rules.bodyContains)) {
      failures.push({
        rule: 'bodyContains',
        expected: show(rules.bodyContains),
        actual: observed.bodyTruncated ? 'not found in the first part of a large body' : 'not found',
        message: `Body does not contain "${show(rules.bodyContains)}"`,
      });
    }
  }

  if (rules?.json?.length) {
    let parsed: unknown;
    let parseError: string | null = null;
    if (observed.bodyTruncated) parseError = 'the body is too large to read as JSON';
    else {
      try {
        parsed = JSON.parse(observed.rawBody);
      } catch {
        parseError = 'the body is not valid JSON';
      }
    }

    for (const rule of rules.json) {
      const expectedText = rule.mode === 'exists' ? 'exists' : `= ${show(rule.value)}`;
      if (parseError) {
        failures.push({
          rule: 'json',
          expected: `${rule.path} ${expectedText}`,
          actual: parseError,
          message: `Could not check ${rule.path}: ${parseError}`,
        });
        continue;
      }
      const found = readPath(parsed, rule.path);
      if (rule.mode === 'exists' && !found.found) {
        failures.push({
          rule: 'json',
          expected: `${rule.path} exists`,
          actual: 'missing',
          message: `${rule.path} is missing from the response`,
        });
      } else if (rule.mode === 'equals' && (!found.found || !deepEqual(found.value, rule.value))) {
        failures.push({
          rule: 'json',
          expected: `${rule.path} = ${show(rule.value)}`,
          actual: found.found ? show(found.value) : 'missing',
          message: `${rule.path} is ${found.found ? show(found.value) : 'missing'}, expected ${show(rule.value)}`,
        });
      }
    }
  }

  return { passed: failures.length === 0, failures };
}
