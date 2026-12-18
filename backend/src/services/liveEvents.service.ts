import { createHash, randomBytes } from 'node:crypto';
import { Redis } from 'ioredis';

/**
 * Live updates (Phase 7). The worker publishes what just happened to a Redis channel, and
 * every API process forwards it to the browsers of the account it belongs to (sseHub.ts).
 *
 * Redis is only a pipe here: nothing is stored, and a lost message is repaired by the
 * browser fetching the data again (it does so after every reconnect, and the pages still
 * poll slowly as a safety net). An event never carries more than the dashboard already
 * shows: no URL, header, body or secret.
 */
export type LiveEvent =
  | {
      type: 'check';
      userId: string;
      apiConfigId: string;
      isUp: boolean;
      statusCode: number | null;
      responseTime: number;
      error: string | null;
      checkedAt: string;
    }
  | {
      type: 'incident';
      userId: string;
      apiConfigId: string;
      incidentId: string;
      action: 'opened' | 'resolved';
    };

/** What a browser receives: the event without the account id, which only routes it. */
export type ClientEvent = Omit<LiveEvent, 'userId'>;

export const TICKET_TTL_SECONDS = 30;

const channelName = (prefix: string) => `${prefix}:live-events`;
const ticketKey = (prefix: string, ticket: string) =>
  `${prefix}:stream-ticket:${createHash('sha256').update(ticket).digest('hex')}`;

/**
 * The Redis side of live updates: publishing events, and one-time tickets that let a browser
 * open the event stream without cookies (the stream is called directly on the API's address,
 * because a hosting proxy may cut a connection that stays open for hours).
 */
export class LiveEventBus {
  // Commands never wait for a Redis that is down: a check must not be slowed by the event pipe.
  private readonly commands: Redis;
  private subscriber: Redis | null = null;
  private subscribed = false;

  constructor(
    private readonly url: string,
    private readonly prefix: string
  ) {
    this.commands = new Redis(url, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
    this.commands.on('error', () => {
      /* reported where a command fails; a down Redis would otherwise log on every retry */
    });
  }

  async publish(event: LiveEvent): Promise<void> {
    await this.commands.publish(channelName(this.prefix), JSON.stringify(event));
  }

  /** A one-time ticket for `userId`, valid for TICKET_TTL_SECONDS. */
  async issueTicket(userId: string): Promise<string> {
    const ticket = randomBytes(24).toString('base64url');
    await this.commands.set(ticketKey(this.prefix, ticket), userId, 'EX', TICKET_TTL_SECONDS);
    return ticket;
  }

  /** Returns the account a ticket belongs to and uses it up, or null if it is unknown, used or expired. */
  async redeemTicket(ticket: unknown): Promise<string | null> {
    if (typeof ticket !== 'string' || ticket.length < 16 || ticket.length > 100) return null;
    return this.commands.getdel(ticketKey(this.prefix, ticket));
  }

  /**
   * Starts listening for events. `onReconnect` runs when the subscription was re-established
   * after a Redis outage: events published meanwhile are gone, so clients should refetch.
   */
  async subscribe(onEvent: (event: LiveEvent) => void, onReconnect: () => void): Promise<void> {
    if (this.subscriber) return;
    // The name shows in CLIENT LIST, which helps when a Redis host says it has too many clients.
    const subscriber = new Redis(this.url, { maxRetriesPerRequest: null, connectionName: `live-events:${this.prefix}` });
    this.subscriber = subscriber;
    subscriber.on('error', (err) => console.error('Live events Redis error:', err.message));
    subscriber.on('message', (_channel, message) => {
      try {
        const event = JSON.parse(message) as LiveEvent;
        if (event && typeof event.userId === 'string') onEvent(event);
      } catch {
        /* not ours */
      }
    });
    // ioredis subscribes again by itself after a reconnect and emits 'ready' each time.
    subscriber.on('ready', () => {
      if (this.subscribed) onReconnect();
    });
    await subscriber.subscribe(channelName(this.prefix));
    this.subscribed = true;
  }

  async close(): Promise<void> {
    this.subscriber?.disconnect();
    this.subscriber = null;
    this.commands.disconnect();
  }
}

let active: LiveEventBus | null = null;

export function setActiveLiveEventBus(bus: LiveEventBus | null) {
  active = bus;
}

export function getActiveLiveEventBus(): LiveEventBus | null {
  return active;
}

let lastWarning = 0;

/**
 * Publishes an event without waiting and without ever throwing: the check is already saved,
 * and a missed live update only means the browser sees it on its next refetch.
 */
export function publishLiveEvent(event: LiveEvent): void {
  if (!active) return;
  active.publish(event).catch((err) => {
    // One line a minute at most, so a Redis outage does not flood the log with every check.
    if (Date.now() - lastWarning > 60_000) {
      lastWarning = Date.now();
      console.warn('Live update not published:', err instanceof Error ? err.message : err);
    }
  });
}
