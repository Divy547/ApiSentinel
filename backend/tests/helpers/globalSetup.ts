import { MongoMemoryServer } from 'mongodb-memory-server';
import type { TestProject } from 'vitest/node';

let mongod: MongoMemoryServer | undefined;

// Starts one throwaway MongoDB for the whole run. Tests never touch Atlas.
export async function setup(project: TestProject) {
  // The default 10s launch timeout is too short for the first start after a download on a slow disk.
  mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60_000 } });
  project.provide('mongoUri', mongod.getUri());
  // Queue tests need a real Redis (BullMQ uses Lua scripts that mocks do not run).
  // Locally: docker run -d -p 127.0.0.1:6380:6379 redis:7-alpine. CI sets TEST_REDIS_URL.
  project.provide('redisUrl', process.env.TEST_REDIS_URL || 'redis://127.0.0.1:6380');
}

export async function teardown() {
  await mongod?.stop();
}

declare module 'vitest' {
  export interface ProvidedContext {
    mongoUri: string;
    redisUrl: string;
  }
}
