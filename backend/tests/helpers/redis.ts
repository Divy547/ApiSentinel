import { inject } from 'vitest';
import { Redis } from 'ioredis';
import { createMonitorQueue, createRedisConnection } from '../../src/queue/monitorQueue.js';

/** A queue under a prefix of its own, so test files never see each other's jobs. */
export function createTestQueue(name: string) {
  const prefix = `test-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const url = inject('redisUrl');
  const connection = createRedisConnection(url);
  const queue = createMonitorQueue(connection, prefix);
  return {
    url,
    prefix,
    queue,
    connection,
    /** Removes every key the test created, then closes the connections. */
    async cleanup() {
      await queue.obliterate({ force: true }).catch(() => {});
      await queue.close();
      const sweeper = new Redis(url);
      const keys = await sweeper.keys(`${prefix}:*`);
      if (keys.length > 0) await sweeper.del(...keys);
      sweeper.disconnect();
      connection.disconnect();
    },
    /** Deletes everything under the prefix, as a Redis restart on a free host would. */
    async wipe() {
      const sweeper = new Redis(url);
      const keys = await sweeper.keys(`${prefix}:*`);
      if (keys.length > 0) await sweeper.del(...keys);
      sweeper.disconnect();
    },
  };
}
