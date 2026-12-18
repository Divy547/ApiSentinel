import { createHmac } from 'node:crypto';
import { executeApiTest } from './apiExecuter.js';
import { DeliveryError } from './deliveryError.js';

const WEBHOOK_TIMEOUT_MS = 10_000;

/** The signature a receiver recomputes: HMAC-SHA256 over "<timestamp>.<raw body>", in hex. */
export function signPayload(secret: string, timestamp: string, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

/**
 * POSTs a JSON body to a URL someone else controls. It goes through the same executor as the
 * monitors, so private addresses are refused at connect time, redirects are checked on every
 * hop, and the response is read only up to a cap. Throws DeliveryError, retryable or not.
 */
export async function postJson(url: string, body: string, headers: Record<string, string> = {}): Promise<void> {
  const result = await executeApiTest({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/json', 'user-agent': 'API-Sentinel-Alerts/1', ...headers },
    body, // a string, so the bytes that were signed are the bytes that are sent
    timeOutMs: WEBHOOK_TIMEOUT_MS,
  });

  if (result.error) {
    // A refused address will not become allowed; anything else may be a passing network problem.
    throw new DeliveryError(result.error.message, result.error.type !== 'BLOCKED_URL');
  }
  const status = result.statusCode!;
  if (status >= 200 && status < 300) return;
  throw new DeliveryError(`The receiver answered HTTP ${status}`, status === 408 || status === 429 || status >= 500);
}
