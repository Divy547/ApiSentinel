import axios from 'axios';
import type { AxiosResponse } from 'axios';
import type { ApiTest } from '../types/apiTest.js';
import { sanitizeHeaders } from '../utils/sanitizeHeaders.js';
import { assertSafeUrl, BlockedUrlError } from '../utils/urlGuards.js';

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

class TimeoutError extends Error {}

// Rejects when the deadline passes, covering DNS lookups as well as the request.
function withDeadline<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new TimeoutError());
    if (signal.aborted) onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

// Redirects are followed by hand so that every hop goes through the URL guard.
async function send(request: ApiTest, signal: AbortSignal): Promise<AxiosResponse> {
  let { method, url } = request;
  let params = request.queryParams;
  let data = method === 'GET' ? undefined : (request.body ?? undefined);
  let headers = sanitizeHeaders(request.headers);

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
      validateStatus: () => true, // observe all responses
    });

    const location = response.headers.location;
    if (!location || !REDIRECT_CODES.includes(response.status)) return response;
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
    const response = await withDeadline(send(request, controller.signal), controller.signal);

    return {
      success: true,                 // request executed successfully
      statusCode: response.status,   // real HTTP status
      responseTime: Date.now() - startTime,
      data: response.data,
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
    } else if (err?.request || err?.code) {
      type = 'NETWORK_ERROR';
      message = err.code ? `Network error (${err.code})` : 'Network error';
    }

    return {
      success: false,                // request did not complete
      statusCode: null,
      responseTime: Date.now() - startTime,
      data: null,
      headers: null,
      error: { type, message }
    };
  } finally {
    clearTimeout(timer);
  }
}
