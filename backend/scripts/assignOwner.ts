// One-off migration for Phase 1: gives the monitors and settings that existed before
// accounts to one account. Dry run by default.
//
//   bun run migrate:assign-owner -- --email you@example.com
//   bun run migrate:assign-owner -- --email you@example.com --apply --backup ./backup.json
//
// The database comes from MONGO_URI (backend/.env). Sign up in the app first.
import 'dotenv/config';
import mongoose from 'mongoose';
import { assignOwner } from '../src/migrations/assignOwner.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

const email = arg('email');
const apply = process.argv.includes('--apply');
const uri = process.env.MONGO_URI;

if (!email || !uri) {
  console.error('Usage: assignOwner --email <address> [--apply --backup <file.json>]  (needs MONGO_URI)');
  process.exit(1);
}

try {
  await mongoose.connect(uri);
  const report = await assignOwner(email, { apply, backupFile: arg('backup') });
  console.log(report);
  if (!apply) console.log('Dry run: nothing changed. Add --apply --backup <file.json> to make the change.');
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
