import type { Request, Response } from 'express';
import type { ClientEvent, LiveEvent } from './liveEvents.service.js';

export interface HubOptions {
  /** A comment line sent this often keeps proxies from closing a quiet connection. */
  heartbeatMs?: number;
  /** Open streams one account may have (several tabs, but not unlimited). */
  maxPerUser?: number;
  /** A stream is closed after this long, and the browser reconnects with a new ticket, which needs a valid session. */
  maxAgeMs?: number;
}

interface Client {
  res: Response;
  heartbeat: NodeJS.Timeout;
  expiry: NodeJS.Timeout;
}

/**
 * The browsers connected to this API process, grouped by account. Each event is written only
 * to the streams of the account it belongs to.
 */
export class SseHub {
  private readonly clients = new Map<string, Set<Client>>();
  private nextId = 1;
  private readonly heartbeatMs: number;
  private readonly maxPerUser: number;
  private readonly maxAgeMs: number;

  constructor(options: HubOptions = {}) {
    this.heartbeatMs = options.heartbeatMs ?? 15_000;
    this.maxPerUser = options.maxPerUser ?? 5;
    this.maxAgeMs = options.maxAgeMs ?? 60 * 60 * 1000;
  }

  /** Number of open streams, for tests and logs. */
  get size(): number {
    let total = 0;
    for (const set of this.clients.values()) total += set.size;
    return total;
  }

  /** Turns the response into an event stream for `userId`. Returns false when the account is at its limit. */
  attach(userId: string, req: Request, res: Response, limit = this.maxPerUser): boolean {
    // The browser may have left while the ticket was being checked; nothing to register then.
    if (res.destroyed || res.writableEnded) return true;
    const existing = this.clients.get(userId);
    if (existing && existing.size >= limit) return false;

    res.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // Tells nginx-style proxies not to hold the response back until it is "full".
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    // Tell the browser to wait 3 s before reconnecting on its own (the client reconnects itself anyway).
    res.write('retry: 3000\n\n');
    res.write('event: ready\ndata: {}\n\n');

    const client: Client = {
      res,
      heartbeat: setInterval(() => res.write(': keep-alive\n\n'), this.heartbeatMs),
      expiry: setTimeout(() => this.drop(userId, client, true), this.maxAgeMs),
    };
    client.heartbeat.unref();
    client.expiry.unref();
    const set = existing ?? new Set<Client>();
    set.add(client);
    this.clients.set(userId, set);

    const cleanup = () => this.drop(userId, client, false);
    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
    return true;
  }

  /** Writes an event to the streams of the account it belongs to. */
  publish(event: LiveEvent): void {
    const set = this.clients.get(event.userId);
    if (!set || set.size === 0) return;
    const { userId: _userId, ...payload } = event;
    this.write(set, `event: ${event.type}\nid: ${this.nextId++}\ndata: ${JSON.stringify(payload satisfies ClientEvent)}\n\n`);
  }

  /** Tells every browser to fetch its data again, for example after events may have been missed. */
  resyncAll(): void {
    for (const set of this.clients.values()) this.write(set, `event: resync\nid: ${this.nextId++}\ndata: {}\n\n`);
  }

  /** Ends every stream (shutdown). Browsers reconnect to whichever instance is running next. */
  closeAll(): void {
    for (const [userId, set] of [...this.clients]) {
      for (const client of [...set]) this.drop(userId, client, true);
    }
  }

  private write(set: Set<Client>, text: string) {
    for (const client of set) {
      try {
        client.res.write(text);
      } catch {
        /* the close handler removes it */
      }
    }
  }

  private drop(userId: string, client: Client, endResponse: boolean) {
    clearInterval(client.heartbeat);
    clearTimeout(client.expiry);
    const set = this.clients.get(userId);
    set?.delete(client);
    if (set && set.size === 0) this.clients.delete(userId);
    if (endResponse && !client.res.writableEnded) client.res.end();
  }
}

let active: SseHub | null = null;

export function setActiveSseHub(hub: SseHub | null) {
  active = hub;
}

export function getActiveSseHub(): SseHub | null {
  return active;
}
