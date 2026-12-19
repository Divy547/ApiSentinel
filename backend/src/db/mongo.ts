import mongoose from 'mongoose';
import { log } from '../utils/logger.js';

export async function connectMongo(uri: string) {
  await mongoose.connect(uri);
  // Wait for index builds. The unique indexes (one log per check slot, one user per email)
  // are what makes duplicate writes impossible, so they must exist before work starts.
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  log.info('MongoDB connected');
}
