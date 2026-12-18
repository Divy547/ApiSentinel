import { describe, expect, it } from 'vitest';
import { evaluateRules, parsePath, readPath } from '../src/services/checkRules.js';
import type { Observed, Rules } from '../src/services/checkRules.js';
import { parseRules } from '../src/validation/rules.js';

const seen = (extra: Partial<Observed> = {}): Observed => ({
  statusCode: 200,
  responseTime: 100,
  rawBody: '{"status":"ok","data":{"items":[{"id":7,"name":"a-b"}],"n":3,"flag":true,"nil":null}}',
  bodyTruncated: false,
  ...extra,
});
const run = (rules: Rules | undefined, extra: Partial<Observed> = {}) => evaluateRules(seen(extra), rules);

describe('default status rule', () => {
  it.each([200, 204, 301, 401, 404, 499])('passes %i without rules', (code) => {
    expect(run(undefined, { statusCode: code }).passed).toBe(true);
  });
  it.each([500, 503])('fails %i without rules', (code) => {
    const result = run({}, { statusCode: code });
    expect(result.passed).toBe(false);
    expect(result.failures[0]).toMatchObject({ rule: 'status', expected: '200-499', actual: String(code) });
  });
});

describe('expectedStatus', () => {
  it('replaces the default rule: a 404 can be the expected answer', () => {
    expect(run({ expectedStatus: [404] }, { statusCode: 404 }).passed).toBe(true);
  });
  it('fails a 200 when only 201 is expected, with expected and actual', () => {
    const { failures } = run({ expectedStatus: [201, 202] });
    expect(failures).toEqual([
      { rule: 'status', expected: '201, 202', actual: '200', message: 'Expected status 201 or 202, got 200' },
    ]);
  });
});

describe('maxResponseTimeMs', () => {
  it('passes at the limit and fails above it', () => {
    expect(run({ maxResponseTimeMs: 100 }).passed).toBe(true);
    const { failures } = run({ maxResponseTimeMs: 99 });
    expect(failures[0]).toMatchObject({ rule: 'responseTime', expected: 'at most 99 ms', actual: '100 ms' });
  });
});

describe('bodyContains', () => {
  it('passes when the text is present and fails, with a message, when it is not', () => {
    expect(run({ bodyContains: '"status":"ok"' }).passed).toBe(true);
    const { failures } = run({ bodyContains: 'healthy' });
    expect(failures[0]).toMatchObject({ rule: 'bodyContains', expected: 'healthy', actual: 'not found' });
  });
  it('is case-sensitive', () => {
    expect(run({ bodyContains: 'OK' }).passed).toBe(false);
  });
  it('says when the body was too large to read all of it', () => {
    const { failures } = run({ bodyContains: 'zzz' }, { bodyTruncated: true });
    expect(failures[0]!.actual).toMatch(/large body/);
  });
});

describe('json rules', () => {
  it('exists passes for present values, including null and false', () => {
    const rules: Rules = { json: [{ path: 'data.nil', mode: 'exists' }, { path: 'data.flag', mode: 'exists' }] };
    expect(run(rules).passed).toBe(true);
  });
  it('exists fails for a missing path', () => {
    const { failures } = run({ json: [{ path: 'data.nope', mode: 'exists' }] });
    expect(failures[0]).toMatchObject({ rule: 'json', expected: 'data.nope exists', actual: 'missing' });
  });
  it.each([
    ['status', 'ok'],
    ['$.data.n', 3],
    ['data.flag', true],
    ['data.nil', null],
    ['data.items[0].id', 7],
    ['data.items[0]["name"]', 'a-b'],
    ['data.items[0]', { id: 7, name: 'a-b' }],
  ])('equals passes for %s', (path, value) => {
    expect(run({ json: [{ path, mode: 'equals', value }] }).passed).toBe(true);
  });
  it('equals is strict about types: "3" is not 3', () => {
    expect(run({ json: [{ path: 'data.n', mode: 'equals', value: '3' }] }).passed).toBe(false);
  });
  it('equals reports expected and actual values', () => {
    const { failures } = run({ json: [{ path: 'status', mode: 'equals', value: 'healthy' }] });
    expect(failures[0]).toMatchObject({ expected: 'status = healthy', actual: 'ok' });
    expect(run({ json: [{ path: 'nope', mode: 'equals', value: 1 }] }).failures[0]!.actual).toBe('missing');
  });
  it('fails, rather than skips, when the body is not JSON or was cut off', () => {
    const rule: Rules = { json: [{ path: 'status', mode: 'exists' }] };
    expect(run(rule, { rawBody: '<html>' }).failures[0]!.actual).toBe('the body is not valid JSON');
    expect(run(rule, { bodyTruncated: true }).failures[0]!.actual).toMatch(/too large/);
  });
  it('shortens long values in the failure record', () => {
    const long = 'x'.repeat(5000);
    const { failures } = run(
      { json: [{ path: 'v', mode: 'equals', value: 'short' }] },
      { rawBody: JSON.stringify({ v: long }) }
    );
    expect(failures[0]!.actual.length).toBeLessThan(250);
    expect(JSON.stringify(failures)).not.toContain(long);
  });
});

describe('several rules', () => {
  it('reports every failing rule, not just the first', () => {
    const { passed, failures } = run(
      { expectedStatus: [201], maxResponseTimeMs: 10, bodyContains: 'nope' },
    );
    expect(passed).toBe(false);
    expect(failures.map((f) => f.rule)).toEqual(['status', 'responseTime', 'bodyContains']);
  });
  it('a 200 with the wrong body is a failure', () => {
    expect(run({ bodyContains: 'healthy' }, { statusCode: 200 }).passed).toBe(false);
  });
});

describe('parsePath and readPath', () => {
  it.each([
    ['a', ['a']],
    ['$.a.b', ['a', 'b']],
    ['a[0].b', ['a', 0, 'b']],
    ['a["x y"]', ['a', 'x y']],
    ["a['k']", ['a', 'k']],
    ['$', []],
  ])('parses %s', (path, parts) => expect(parsePath(path)).toEqual(parts));
  it.each(['a..b', 'a[', 'a[x]', '.[0', 'a b'])('rejects %s', (path) => expect(parsePath(path)).toBeNull());
  it('does not read inherited properties', () => {
    expect(readPath({}, 'constructor').found).toBe(false);
    expect(readPath({}, '__proto__').found).toBe(false);
    expect(readPath([1], 'length').found).toBe(false);
  });
  it('does not index into strings or mix arrays and keys', () => {
    expect(readPath({ a: 'xyz' }, 'a[0]').found).toBe(false);
    expect(readPath({ a: [1] }, 'a.0').found).toBe(false);
  });
});

describe('parseRules', () => {
  it('accepts a full rule set and cleans it', () => {
    const r = parseRules({
      expectedStatus: [200, 200, 201],
      maxResponseTimeMs: 500,
      bodyContains: 'ok',
      json: [{ path: 'a', mode: 'exists', value: 'ignored' }, { path: 'b', mode: 'equals', value: [1] }],
    });
    expect(r).toEqual({
      ok: true,
      rules: {
        expectedStatus: [200, 201],
        maxResponseTimeMs: 500,
        bodyContains: 'ok',
        json: [{ path: 'a', mode: 'exists' }, { path: 'b', mode: 'equals', value: [1] }],
      },
    });
  });
  it('treats missing, empty and null as no rules', () => {
    for (const input of [undefined, null, {}, { expectedStatus: [], bodyContains: '', maxResponseTimeMs: null, json: [] }]) {
      expect(JSON.parse(JSON.stringify((parseRules(input) as any).rules))).toEqual({});
    }
  });
  it.each([
    ['a status outside 100-599', { expectedStatus: [99] }],
    ['a fractional status', { expectedStatus: [200.5] }],
    ['too many statuses', { expectedStatus: Array.from({ length: 11 }, (_, i) => 200 + i) }],
    ['a zero time limit', { maxResponseTimeMs: 0 }],
    ['an over-long time limit', { maxResponseTimeMs: 70_000 }],
    ['over-long body text', { bodyContains: 'x'.repeat(201) }],
    ['a bad JSON path', { json: [{ path: 'a..b', mode: 'exists' }] }],
    ['equals without a value', { json: [{ path: 'a', mode: 'equals' }] }],
    ['an unknown mode', { json: [{ path: 'a', mode: 'regex' }] }],
    ['too many JSON rules', { json: Array.from({ length: 6 }, () => ({ path: 'a', mode: 'exists' })) }],
    ['an unknown rule', { bodyRegex: '.*' }],
    ['a non-object', 'nope'],
  ])('rejects %s with a message', (_label, input) => {
    const r = parseRules(input);
    expect(r.ok).toBe(false);
    expect((r as any).message).toBeTruthy();
  });
});
