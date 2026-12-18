// One-off migration for Phase 3: encrypts header values saved before encryption existed.
// Dry run by default.
//
//   bun run migrate:encrypt-headers
//   bun run migrate:encrypt-headers -- --apply --backup ./headers-backup.json
//
// Needs MONGO_URI and ENCRYPTION_KEY (backend/.env). The backup file holds the secrets in
// plaintext: keep it private and delete it once you have checked the result.
import 'dotenv/config';
import mongoose from 'mongoose';
import { encryptStoredHeaders } from '../src/migrations/encryptHeaders.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

const apply = process.argv.includes('--apply');
const uri = process.env.MONGO_URI;

if (!uri || !process.env.ENCRYPTION_KEY) {
  console.error('Needs MONGO_URI and ENCRYPTION_KEY in the environment (backend/.env).');
  process.exit(1);
}

try {
  await mongoose.connect(uri);
  const report = await encryptStoredHeaders({ apply, backupFile: arg('backup') });
  console.log(report);
  if (!apply) console.log('Dry run: nothing changed. Add --apply --backup <file.json> to make the change.');
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
