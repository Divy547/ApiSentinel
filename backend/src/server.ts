// Must be the first import: ES modules evaluate imports before the rest of this
// file, so a later dotenv.config() call would run after app.ts had read process.env.
import 'dotenv/config';

import app from './app.js';
import { loadEnv } from './config/env.js';
import { connectMongo } from './db/mongo.js';
import { startApiMonitoringService } from './services/apiMonitor.service.js';

async function startServer() {
  try {
    const env = loadEnv();
    app.set('trust proxy', env.TRUST_PROXY);
    await connectMongo(env.MONGO_URI);
    startApiMonitoringService();
    app.listen(env.PORT, () => {
      console.log(`Server running at http://localhost:${env.PORT}`);
    });
  } catch (error) {
    console.error('Failed to start server:', error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

startServer();
