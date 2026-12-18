// Turns on raw log expiry (Phase 6): MongoDB then deletes check logs older than 7 days. Dry run by default.
//
//   bun run migrate:enable-retention
//   bun run migrate:enable-retention -- --apply --backup ./old-logs.ndjson [--days 7]
//
// The database comes from MONGO_URI (backend/.env). Run the worker first so the hourly
// summaries exist; the script refuses if any log that would be deleted is not counted in them.
import 'dotenv/config';
import mongoose from 'mongoose';
import { connectMongo } from '../src/db/mongo.js';
import { logRetentionDays } from '../src/config/retention.js';
import { checkRetention, enableLogRetention } from '../src/services/retention.service.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

const apply = process.argv.includes('--apply');
const days = Number(arg('days') ?? logRetentionDays());
const uri = process.env.MONGO_URI;

if (!uri || !Number.isInteger(days) || days < 1) {
  console.error('Usage: enableRetention [--days 7] [--apply --backup <file.ndjson>]  (needs MONGO_URI)');
  process.exit(1);
}

try {
  await connectMongo(uri);
  if (apply) {
    console.log(await enableLogRetention({ days, backupFile: arg('backup') }));
  } else {
    const report = await checkRetention(days);
    console.log(report);
    console.log(
      report.uncovered.length > 0
        ? 'Not ready: the summaries do not cover every old log yet. Let the worker run, then try again.'
        : `Dry run: nothing changed. ${report.expiring} logs older than ${days} days would be deleted. Add --apply --backup <file.ndjson> to back them up and turn expiry on.`
    );
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
