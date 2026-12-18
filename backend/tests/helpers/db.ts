import mongoose from 'mongoose';
import { inject } from 'vitest';

/** Connects mongoose to a database named after the test file, on the shared in-memory mongod. */
export async function connectTestDb(name: string) {
  const base = inject('mongoUri').replace(/\/$/, '');
  await mongoose.connect(`${base}/${name}`);
}

export async function clearTestDb() {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
}

export async function disconnectTestDb() {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}
