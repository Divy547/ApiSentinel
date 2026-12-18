import http from 'node:http';
import https from 'node:https';
import type { Readable } from 'node:stream';
import axios from 'axios';
import type { AxiosResponse } from 'axios';
import type { ApiTest } from '../types/apiTest.js';
import { sanitizeHeaders } from '../utils/sanitizeHeaders.js';
import { assertSafeUrl, BlockedUrlError, guardedLookup } from '../utils/urlGuards.js';

type ApiErrorType =
  | 'TIMEOUT'
  | 'BLOCKED_URL'
  | 'NETWORK_ERROR'
  | 'UNKNOWN_ERROR';

const DEFAULT_TIMEOUT = 10000;
const MAX_TIMEOUT = 30000;
const MAX_REDIRECTS = 5;
const REDIRECT_CODES = [301, 302, 303, 307, 308];
const CREDENTIAL_HEADERS = ['authorization', 'cookie', 'proxy-authorization'];

/** The most response body that is read. The rest is dropped, and nothing here is stored. */
export const MAX_BODY_BYTES = 256 * 1024;

// Connections resolve names through the guard, so they only reach the addresses it approved.
const httpAgent = new http.Agent({ lookup: guardedLookup });
const httpsAgent = new https.Agent({ lookup: guardedLookup });

class TimeoutError extends Error {}

function isStream(value: unknown): value is Readable {
  return typeof (value as Readable | null)?.pipe === 'function';
}

/** Reads at most MAX_BODY_BYTES from the response, then drops the connection. */
async function readCapped(data: unknown): Promise<{ text: string; truncated: boolean }> {
  if (!isStream(data)) {
    // Not a stream (a test double, or an empty body): use what we were given.
    const text = data == null ? '' : typeof data === 'string' ? data : JSON.stringify(data);
    return { text, truncated: false };
  }
  const chunks: Buffer[] = [];
  let size = 0;
  let truncated = false;
  for await (const chunk of data) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (size + buf.length > MAX_BODY_BYTES) {
      chunks.push(buf.subarray(0, MAX_BODY_BYTES - size));
      truncated = true;
      data.destroy();
      break;
    }
    chunks.push(buf);
    size += buf.length;
  }
  return { text: Buffer.concat(chunks).toString('utf8'), truncated };
}

function parseBody(text: string, contentType: unknown, truncated: boolean): unknown {
  const looksJson = /json/i.test(String(contentType ?? '')) || /^\s*[[{]/.test(text);
  if (looksJson && !truncated) {
    try {
      return JSON.parse(text);
    } catch {
      /* not JSON after all: fall through to the text */
    }
  }
  return text;
}

// Rejects when the deadline passes, covering DNS lookups as well as the request.
function withDeadline<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new TimeoutError());
    if (signal.aborted) onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/**
 * When the certificate the server presented expires, from the connection a response arrived on.
 * Null for plain HTTP, or when the connection gives no usable date.
 */
export function certificateExpiry(response: Pick<AxiosResponse, 'request'>): Date | null {
  const socket = response.request?.socket;
  if (typeof socket?.getPeerCertificate !== 'function') return null;
  try {
    const validTo = socket.getPeerCertificate()?.valid_to;
    const date = validTo ? new Date(validTo) : null;
    return date && !Number.isNaN(date.getTime()) ? date : null;
  } catch {
    return null;
  }
}

// Redirects are followed by hand so that every hop goes through the URL guard.
interface Sent {
  response: AxiosResponse;
  rawBody: string;
  bodyTruncated: boolean;
  /** The certificate of the first HTTPS address contacted: the monitored host, not wherever a redirect ends. */
  certExpiresAt: Date | null;
}

async function send(request: ApiTest, signal: AbortSignal): Promise<Sent> {
  let { method, url } = request;
  let params = request.queryParams;
  let data = method === 'GET' ? undefined : (request.body ?? undefined);
  let headers = sanitizeHeaders(request.headers);
  let certExpiresAt: Date | null = null;

  for (let hop = 0; ; hop++) {
    await assertSafeUrl(url);

    const response = await axios({
      method,
      url,
      headers,
      params,
      data,
      signal,
      maxRedirects: 0,
      responseType: 'stream', // so the body can be capped instead of buffered whole
      httpAgent,
      httpsAgent,
      validateStatus: () => true, // observe all responses
    });

    // Read before the body: the connection may be closed once the body has been read.
    if (certExpiresAt === null) certExpiresAt = certificateExpiry(response);

    const location = response.headers.location;
    if (!location || !REDIRECT_CODES.includes(response.status)) {
      const { text, truncated } = await readCapped(response.data);
      return { response, rawBody: text, bodyTruncated: truncated, certExpiresAt };
    }
    if (isStream(response.data)) response.data.destroy();
    if (hop >= MAX_REDIRECTS) throw new Error('Too many redirects');

    const next = new URL(location, url);
    if (next.origin !== new URL(url).origin) {
      headers = Object.fromEntries(
        Object.entries(headers).filter(([k]) => !CREDENTIAL_HEADERS.includes(k.toLowerCase()))
      );
    }
    if (response.status === 303 || (response.status < 303 && method === 'POST')) {
      method = 'GET';
      data = undefined;
    }
    url = next.href;
    params = undefined; // the Location header already carries its own query string
  }
}

export async function executeApiTest(request: ApiTest) {
  const startTime = Date.now();

  const timeout =
    typeof request.timeOutMs === 'number' && request.timeOutMs > 0
      ? Math.min(request.timeOutMs, MAX_TIMEOUT)
      : DEFAULT_TIMEOUT;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const { response, rawBody, bodyTruncated, certExpiresAt } = await withDeadline(
      send(request, controller.signal),
      controller.signal
    );

    return {
      success: true,                 // request executed successfully
      statusCode: response.status,   // real HTTP status
      responseTime: Date.now() - startTime,
      data: parseBody(rawBody, response.headers['content-type'], bodyTruncated),
      rawBody,                       // the capped body as text, for the response checks
      bodyTruncated,
      certExpiresAt,                 // when the HTTPS certificate expires; null for HTTP
      headers: response.headers,
      error: null
    };
  } catch (err: any) {
    let type: ApiErrorType = 'UNKNOWN_ERROR';
    let message = err?.message || 'Request failed';

    if (err instanceof TimeoutError || controller.signal.aborted) {
      type = 'TIMEOUT';
      message = 'Request timed out';
    } else if (err instanceof BlockedUrlError) {
      type = 'BLOCKED_URL';
    } else if (err?.code === 'ERR_BLOCKED_URL' || err?.cause?.code === 'ERR_BLOCKED_URL') {
      // Raised by the connection-time DNS guard and wrapped by axios.
      type = 'BLOCKED_URL';
      message = 'Private or local addresses are not allowed';
    } else if (err?.request || err?.code) {
      type = 'NETWORK_ERROR';
      message = err.code ? `Network error (${err.code})` : 'Network error';
    }

    return {
      success: false,                // request did not complete
      statusCode: null,
      responseTime: Date.now() - startTime,
      data: null,
      rawBody: '',
      bodyTruncated: false,
      certExpiresAt: null,
      headers: null,
      error: { type, message }
    };
  } finally {
    clearTimeout(timer);
  }
}
