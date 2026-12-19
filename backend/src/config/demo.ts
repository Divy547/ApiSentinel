// The shared demo account: one fixed id, so everything that treats it specially can recognise it without a lookup.
export const DEMO_USER_ID = 'de0000000000000000000001';
/** `.invalid` never resolves (RFC 2606), so nobody can own this address. */
export const DEMO_EMAIL = 'demo@apisentinel.invalid';
/** Visitors share the account, so its sessions are short and never renewed. */
export const DEMO_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
/** Live streams the demo may have open at once, over all visitors. The rest poll. */
export const DEMO_MAX_STREAMS = 60;

export const isDemo = (userId: unknown): boolean => String(userId) === DEMO_USER_ID;

/**
 * The public address of this API, which the demo's monitors call. DEMO_URL wins; Render sets
 * RENDER_EXTERNAL_URL by itself. null = no demo here.
 */
export function demoUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const url = env.DEMO_URL?.trim() || env.RENDER_EXTERNAL_URL?.trim();
  return !url || url === 'off' ? null : url.replace(/\/+$/, '');
}
