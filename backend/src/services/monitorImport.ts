import { parse as parseYaml } from 'yaml';
import { isValidUrl } from '../utils/validator.js';

// Turns a Postman collection or an OpenAPI/Swagger file into monitors to create. Nothing here touches
// the database or the network: it only reads the file and says what it would create and what it skipped, and why.

export class ImportError extends Error {}

export type ImportMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';
const SUPPORTED_METHODS: readonly string[] = ['GET', 'POST', 'PUT', 'DELETE'];

export interface ImportOptions {
  /** POST, PUT and DELETE requests are only imported when asked for: a monitor sends its request on every check. */
  includeUnsafeMethods?: boolean;
  /** Used instead of the file's own server address (OpenAPI only). */
  baseUrl?: string;
}

export interface Candidate {
  name: string;
  method: ImportMethod;
  url: string;
  headers: Record<string, string>;
  queryParams: Record<string, string>;
  body?: unknown;
}
export interface Skipped {
  name: string;
  reason: string;
}
export interface ParseResult {
  format: 'postman' | 'openapi';
  candidates: Candidate[];
  skipped: Skipped[];
  warnings: string[];
}

/** Most requests or operations looked at in one file. */
export const MAX_IMPORT_ITEMS = 500;
const MAX_NAME_LENGTH = 100;

type Obj = Record<string, any>;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);

// ------------------------------------------------------------------ reading

/** The file as an object: JSON first, then YAML. Objects (an API client sending JSON) are used as they are. */
export function readSource(source: unknown): Obj {
  if (isObj(source)) return source;
  if (typeof source !== 'string' || source.trim() === '') {
    throw new ImportError('Send the file\'s content as text, or as a JSON object');
  }
  const text = source.replace(/^\uFEFF/, '').trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    try {
      parsed = parseYaml(text, { maxAliasCount: 50 });
    } catch {
      throw new ImportError('The file is neither valid JSON nor valid YAML');
    }
  }
  if (!isObj(parsed)) throw new ImportError('The file is not a Postman collection or an OpenAPI description');
  return parsed;
}

export function detectFormat(doc: Obj): 'postman' | 'openapi' | null {
  if (typeof doc.openapi === 'string' || typeof doc.swagger === 'string') return 'openapi';
  const schema = typeof doc.info?.schema === 'string' ? doc.info.schema : '';
  if (/postman|collection/i.test(schema) || (isObj(doc.info) && Array.isArray(doc.item))) return 'postman';
  return null;
}

export function parseImport(source: unknown, format: string | undefined, options: ImportOptions = {}): ParseResult {
  const doc = readSource(source);
  const detected = detectFormat(doc);
  if (format && format !== 'auto' && format !== detected) {
    throw new ImportError(
      detected
        ? `This file is ${detected === 'postman' ? 'a Postman collection' : 'an OpenAPI description'}, not ${format === 'postman' ? 'a Postman collection' : 'an OpenAPI description'}`
        : 'The file is not a Postman collection or an OpenAPI description'
    );
  }
  if (!detected) throw new ImportError('The file is not a Postman collection (v2) or an OpenAPI/Swagger description');
  return detected === 'postman' ? parsePostman(doc, options) : parseOpenApi(doc, options);
}

// --------------------------------------------------------------- shared bits

const clipName = (name: string) => (name.length > MAX_NAME_LENGTH ? `${name.slice(0, MAX_NAME_LENGTH - 1)}…` : name);

function unsafeReason(method: string, options: ImportOptions): string | null {
  if (!SUPPORTED_METHODS.includes(method)) return `${method} requests are not supported (only GET, POST, PUT and DELETE)`;
  if (method !== 'GET' && !options.includeUnsafeMethods) {
    return `${method} requests are not imported unless you ask for them: a monitor sends its request on every check`;
  }
  return null;
}

const VARIABLE = /\{\{\s*([^{}]+?)\s*\}\}/g;

/** Replaces {{name}} with the value of a variable. `missing` lists the names that have no value. */
function fillVariables(text: string, vars: Map<string, string>): { value: string; missing: string[] } {
  const missing: string[] = [];
  const value = text.replace(VARIABLE, (whole, name: string) => {
    const found = vars.get(name);
    // A value that itself holds {{...}} is not resolved further.
    if (found === undefined || found.includes('{{')) {
      missing.push(name);
      return whole;
    }
    return found;
  });
  return { value, missing };
}

// ------------------------------------------------------------------ Postman

/** Postman stores key/value lists as arrays of { key, value } (v2.1) or, for auth in v2.0, as a plain object. */
function pairs(list: unknown): { key: string; value: string; disabled: boolean }[] {
  if (Array.isArray(list)) {
    return list
      .filter((p) => isObj(p) && typeof p.key === 'string')
      .map((p) => ({ key: p.key as string, value: p.value == null ? '' : String(p.value), disabled: p.disabled === true }));
  }
  if (isObj(list)) return Object.entries(list).map(([key, value]) => ({ key, value: value == null ? '' : String(value), disabled: false }));
  return [];
}

function parsePostman(doc: Obj, options: ImportOptions): ParseResult {
  const result: ParseResult = { format: 'postman', candidates: [], skipped: [], warnings: [] };
  const vars = new Map<string, string>();
  for (const v of pairs(doc.variable)) if (!v.disabled) vars.set(v.key, v.value);
  let seen = 0;

  const walk = (items: unknown, path: string[], inheritedAuth: unknown) => {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (!isObj(item)) continue;
      const auth = item.auth !== undefined ? item.auth : inheritedAuth;
      const label = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'Unnamed request';
      if (Array.isArray(item.item)) {
        walk(item.item, [...path, label], auth);
        continue;
      }
      if (item.request === undefined) continue;
      if (++seen > MAX_IMPORT_ITEMS) {
        if (seen === MAX_IMPORT_ITEMS + 1) result.warnings.push(`Only the first ${MAX_IMPORT_ITEMS} requests were read.`);
        continue;
      }
      const name = clipName([...path, label].join(' / '));
      const built = postmanRequest(item.request, request_auth(item.request, auth), vars, options);
      if ('skip' in built) result.skipped.push({ name, reason: built.skip });
      else result.candidates.push({ name, ...built });
    }
  };
  walk(doc.item, [], doc.auth);
  return result;
}

const request_auth = (request: unknown, inherited: unknown) => (isObj(request) && request.auth !== undefined ? request.auth : inherited);

function postmanRequest(
  request: unknown,
  auth: unknown,
  vars: Map<string, string>,
  options: ImportOptions
): Omit<Candidate, 'name'> | { skip: string } {
  // A bare string is a GET of that address.
  const req: Obj = typeof request === 'string' ? { method: 'GET', url: request } : isObj(request) ? request : {};
  const method = String(req.method ?? 'GET').toUpperCase();
  const refused = unsafeReason(method, options);
  if (refused) return { skip: refused };

  // ---- address
  const urlInfo: Obj = typeof req.url === 'string' ? { raw: req.url } : isObj(req.url) ? req.url : {};
  let raw = typeof urlInfo.raw === 'string' ? urlInfo.raw : '';
  if (!raw && Array.isArray(urlInfo.host)) {
    const host = urlInfo.host.join('.');
    const path = Array.isArray(urlInfo.path) ? urlInfo.path.join('/') : '';
    raw = `${urlInfo.protocol ?? 'https'}://${host}${urlInfo.port ? `:${urlInfo.port}` : ''}/${path}`;
  }
  if (!raw) return { skip: 'It has no address' };
  const [rawBase = '', rawQuery = ''] = splitOnce(raw, '?');

  const local = new Map(vars);
  for (const v of pairs(urlInfo.variable)) local.set(`:${v.key}`, v.value);
  let base = rawBase;
  for (const [key, value] of local) if (key.startsWith(':')) base = base.replaceAll(`/${key}`, `/${encodeURIComponent(value)}`);
  const filledBase = fillVariables(base, local);
  if (filledBase.missing.length) return { skip: `It uses the variable ${formatMissing(filledBase.missing)}, which has no value in the collection` };
  if (/\/:[A-Za-z_]/.test(filledBase.value.replace(/^[a-z]+:\/\//i, ''))) return { skip: 'Its address has a path parameter without a value (such as /:id)' };

  // ---- query
  const queryParams: Record<string, string> = {};
  const queryList = Array.isArray(urlInfo.query)
    ? pairs(urlInfo.query)
    : rawQuery
      ? [...new URLSearchParams(rawQuery.split('#')[0]).entries()].map(([key, value]) => ({ key, value, disabled: false }))
      : [];
  for (const q of queryList) {
    if (q.disabled) continue;
    const filled = fillVariables(q.value, local);
    const key = fillVariables(q.key, local);
    if (filled.missing.length || key.missing.length) {
      return { skip: `Its query uses the variable ${formatMissing([...filled.missing, ...key.missing])}, which has no value in the collection` };
    }
    queryParams[key.value] = filled.value;
  }

  let url: string;
  try {
    const parsed = new URL(filledBase.value.split('#')[0]!);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { skip: 'Its address is not an http or https address' };
    parsed.search = '';
    parsed.hash = '';
    url = parsed.href;
  } catch {
    return { skip: 'Its address is not a valid URL' };
  }
  if (!isValidUrl(url)) return { skip: 'Its address is not a valid URL' };

  // ---- headers
  const headers: Record<string, string> = {};
  for (const h of pairs(req.header)) {
    if (h.disabled) continue;
    const filled = fillVariables(h.value, local);
    if (filled.missing.length) return { skip: `The header ${h.key} uses the variable ${formatMissing(filled.missing)}, which has no value in the collection` };
    headers[h.key] = filled.value;
  }
  const authResult = postmanAuth(auth, local);
  if ('skip' in authResult) return authResult;
  const has = (name: string) => Object.keys(headers).some((h) => h.toLowerCase() === name.toLowerCase());
  if (authResult.header && !has(authResult.header[0])) headers[authResult.header[0]] = authResult.header[1];
  if (authResult.query) queryParams[authResult.query[0]] = authResult.query[1];

  // ---- body
  const candidate: Omit<Candidate, 'name'> = { method: method as ImportMethod, url, headers, queryParams };
  if (method !== 'GET' && isObj(req.body) && req.body.mode) {
    if (req.body.mode !== 'raw') return { skip: `Its ${req.body.mode} body is not supported (only raw text and JSON)` };
    const filled = fillVariables(String(req.body.raw ?? ''), local);
    if (filled.missing.length) return { skip: `Its body uses the variable ${formatMissing(filled.missing)}, which has no value in the collection` };
    if (filled.value.trim()) {
      try {
        candidate.body = JSON.parse(filled.value);
      } catch {
        candidate.body = filled.value;
      }
    }
  }
  return candidate;
}

type AuthResult = { header?: [string, string]; query?: [string, string] } | { skip: string };

function postmanAuth(auth: unknown, vars: Map<string, string>): AuthResult {
  if (!isObj(auth) || typeof auth.type !== 'string' || auth.type === 'noauth') return {};
  const fields = new Map(pairs(auth[auth.type]).map((p) => [p.key, p.value]));
  const need = (...names: string[]) => {
    const values: string[] = [];
    for (const n of names) {
      const filled = fillVariables(fields.get(n) ?? '', vars);
      if (filled.missing.length) return { skip: `Its ${auth.type} authentication uses the variable ${formatMissing(filled.missing)}, which has no value in the collection` };
      values.push(filled.value);
    }
    return values;
  };
  if (auth.type === 'bearer') {
    const v = need('token');
    return 'skip' in v ? v : v[0] ? { header: ['Authorization', `Bearer ${v[0]}`] } : {};
  }
  if (auth.type === 'basic') {
    const v = need('username', 'password');
    return 'skip' in v ? v : { header: ['Authorization', `Basic ${Buffer.from(`${v[0]}:${v[1]}`).toString('base64')}`] };
  }
  if (auth.type === 'apikey') {
    const v = need('key', 'value');
    if ('skip' in v) return v;
    if (!v[0]) return {};
    return fields.get('in') === 'query' ? { query: [v[0], v[1]!] } : { header: [v[0], v[1]!] };
  }
  return { skip: `It uses ${auth.type} authentication, which is not supported` };
}

const formatMissing = (names: string[]) => [...new Set(names)].map((n) => `{{${n}}}`).join(', ');

function splitOnce(text: string, separator: string): [string, string] {
  const at = text.indexOf(separator);
  return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + 1)];
}

// ------------------------------------------------------------------ OpenAPI

const OPENAPI_METHODS = ['get', 'post', 'put', 'delete'] as const;

/** Follows a local `$ref` such as #/components/parameters/Id. Anything else is left as it is. */
function deref(doc: Obj, node: unknown): unknown {
  let current = node;
  for (let i = 0; i < 10 && isObj(current) && typeof current.$ref === 'string'; i++) {
    const ref = current.$ref as string;
    if (!ref.startsWith('#/')) return current;
    current = ref
      .slice(2)
      .split('/')
      .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'))
      .reduce<unknown>((n, part) => (isObj(n) || Array.isArray(n) ? (n as any)[part] : undefined), doc);
  }
  return current;
}

function openApiBase(doc: Obj, override?: string): string | null {
  if (override) return override.replace(/\/+$/, '');
  if (typeof doc.openapi === 'string') {
    const server = Array.isArray(doc.servers) ? doc.servers[0] : undefined;
    if (!isObj(server) || typeof server.url !== 'string') return null;
    let url = server.url;
    if (isObj(server.variables)) {
      for (const [name, v] of Object.entries<any>(server.variables)) if (v?.default !== undefined) url = url.replaceAll(`{${name}}`, String(v.default));
    }
    return /^https?:\/\/[^{}]+$/i.test(url) ? url.replace(/\/+$/, '') : null;
  }
  if (typeof doc.host !== 'string') return null;
  const scheme = Array.isArray(doc.schemes) && doc.schemes.length && !doc.schemes.includes('https') ? doc.schemes[0] : 'https';
  return `${scheme}://${doc.host}${typeof doc.basePath === 'string' ? doc.basePath.replace(/\/+$/, '') : ''}`;
}

/** A usable example value of a parameter: an explicit example, a default, or the first enum value. */
function exampleValue(param: Obj): string | null {
  const schema = isObj(param.schema) ? param.schema : param; // Swagger 2 keeps the type on the parameter itself
  const first = isObj(param.examples) ? Object.values<any>(param.examples)[0]?.value : undefined;
  const candidate = param.example ?? first ?? schema.example ?? schema.default ?? (Array.isArray(schema.enum) ? schema.enum[0] : undefined);
  return candidate === undefined || candidate === null || typeof candidate === 'object' ? null : String(candidate);
}

function parseOpenApi(doc: Obj, options: ImportOptions): ParseResult {
  const result: ParseResult = { format: 'openapi', candidates: [], skipped: [], warnings: [] };
  const base = openApiBase(doc, options.baseUrl);
  if (!base) {
    throw new ImportError('The file gives no absolute server address. Enter the base URL of the API (for example https://api.example.com).');
  }
  if (!isObj(doc.paths)) throw new ImportError('The file has no paths');

  const globalSecured = requiresSecurity(doc.security);
  let secured = 0;
  let seen = 0;

  for (const [path, rawItem] of Object.entries(doc.paths)) {
    const item = deref(doc, rawItem);
    if (!isObj(item)) continue;
    for (const methodKey of OPENAPI_METHODS) {
      const op = deref(doc, item[methodKey]);
      if (!isObj(op)) continue;
      if (++seen > MAX_IMPORT_ITEMS) {
        if (seen === MAX_IMPORT_ITEMS + 1) result.warnings.push(`Only the first ${MAX_IMPORT_ITEMS} operations were read.`);
        continue;
      }
      const method = methodKey.toUpperCase();
      const name = clipName(`${typeof op.summary === 'string' && op.summary.trim() ? op.summary.trim() : typeof op.operationId === 'string' && op.operationId ? op.operationId : `${method} ${path}`}`);
      const refused = unsafeReason(method, options);
      if (refused) { result.skipped.push({ name, reason: refused }); continue; }
      if (op.deprecated === true) { result.skipped.push({ name, reason: 'The operation is deprecated' }); continue; }

      // Parameters of the path and of the operation; the operation's win.
      const params = new Map<string, Obj>();
      for (const raw of [...(Array.isArray(item.parameters) ? item.parameters : []), ...(Array.isArray(op.parameters) ? op.parameters : [])]) {
        const p = deref(doc, raw);
        if (isObj(p) && typeof p.name === 'string' && typeof p.in === 'string') params.set(`${p.in}:${p.name}`, p);
      }

      let missing: string | null = null;
      const filledPath = path.replace(/\{([^}]+)\}/g, (_whole, param: string) => {
        const value = params.has(`path:${param}`) ? exampleValue(params.get(`path:${param}`)!) : null;
        if (value === null) missing ??= `The path parameter {${param}} has no example or default value`;
        return encodeURIComponent(value ?? '');
      });
      const queryParams: Record<string, string> = {};
      for (const p of params.values()) {
        if (p.in !== 'query' || p.required !== true) continue;
        const value = exampleValue(p);
        if (value === null) missing ??= `The required query parameter ${p.name} has no example or default value`;
        else queryParams[p.name] = value;
      }
      const headers: Record<string, string> = {};
      for (const p of params.values()) {
        if (p.in !== 'header' || p.required !== true) continue;
        const value = exampleValue(p);
        if (value === null) missing ??= `The required header ${p.name} has no example or default value`;
        else headers[p.name] = value;
      }
      if (missing) { result.skipped.push({ name, reason: missing }); continue; }

      const candidate: Candidate = { name, method: method as ImportMethod, url: `${base}${filledPath.startsWith('/') ? '' : '/'}${filledPath}`, headers, queryParams };
      if (!isValidUrl(candidate.url)) { result.skipped.push({ name, reason: 'The address is not a valid http or https URL' }); continue; }

      if (method !== 'GET') {
        const body = openApiBody(doc, op);
        if (body.found) candidate.body = body.value;
        else if (body.required) { result.skipped.push({ name, reason: 'It needs a request body, and the file has no example of one' }); continue; }
      }
      if (requiresSecurity(op.security !== undefined ? op.security : doc.security) || (op.security === undefined && globalSecured)) secured++;
      result.candidates.push(candidate);
    }
  }
  if (secured > 0) {
    result.warnings.push(
      `${secured} of these operations need authentication. Nothing is imported for it, so those monitors send no credentials and will probably get 401 ` +
        '(which counts as up). Edit each monitor to add its headers.'
    );
  }
  return result;
}

function requiresSecurity(security: unknown): boolean {
  return Array.isArray(security) && security.some((requirement) => isObj(requirement) && Object.keys(requirement).length > 0);
}

/** The example request body of an operation (OpenAPI 3 requestBody, or a Swagger 2 body parameter). */
function openApiBody(doc: Obj, op: Obj): { found: boolean; value?: unknown; required: boolean } {
  const body = deref(doc, op.requestBody);
  if (isObj(body)) {
    const content = isObj(body.content) ? (deref(doc, body.content['application/json']) ?? Object.values<any>(body.content)[0]) : undefined;
    const media = deref(doc, content);
    if (isObj(media)) {
      const fromExamples = isObj(media.examples) ? (Object.values<any>(media.examples)[0] as Obj | undefined)?.value : undefined;
      const schema = deref(doc, media.schema);
      const value = media.example ?? fromExamples ?? (isObj(schema) ? schema.example : undefined);
      if (value !== undefined) return { found: true, value, required: body.required === true };
    }
    return { found: false, required: body.required === true };
  }
  const swaggerBody = (Array.isArray(op.parameters) ? op.parameters : []).map((p: unknown) => deref(doc, p)).find((p: unknown) => isObj(p) && p.in === 'body');
  if (isObj(swaggerBody)) {
    const schema = deref(doc, swaggerBody.schema);
    const value = isObj(schema) ? schema.example : undefined;
    return value !== undefined ? { found: true, value, required: swaggerBody.required === true } : { found: false, required: swaggerBody.required === true };
  }
  return { found: false, required: false };
}
