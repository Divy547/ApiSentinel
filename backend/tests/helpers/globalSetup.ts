import { MongoMemoryServer } from 'mongodb-memory-server';
import type { TestProject } from 'vitest/node';

let mongod: MongoMemoryServer | undefined;

// Starts one throwaway MongoDB for the whole run. Tests never touch Atlas.
export async function setup(project: TestProject) {
  // The default 10s launch timeout is too short for the first start after a download on a slow disk.
  mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60_000 } });
  project.provide('mongoUri', mongod.getUri());
}

export async function teardown() {
  await mongod?.stop();
}

declare module 'vitest' {
  export interface ProvidedContext {
    mongoUri: string;
  }
}
