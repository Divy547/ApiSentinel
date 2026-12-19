// Starts the real API and worker for the browser tests, on a throwaway MongoDB (in memory) and a
// throwaway Redis key prefix. It sets every variable itself, so nothing comes from backend/.env:
// never the real database, never a real email provider (emails go to the log, where tests read them).
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { API_LOG, API_PORT, MONGO_PORT, REDIS_URL, WEB_PORT } from "./ports.mjs";

const backend = path.resolve(import.meta.dirname, "../../backend");
const { MongoMemoryServer } = createRequire(path.join(backend, "package.json"))("mongodb-memory-server");

fs.mkdirSync(path.dirname(API_LOG), { recursive: true });
// Its own output folder: dist/ may belong to something the developer is running
const out = path.join(backend, "node_modules/.cache/e2e");
execFileSync(path.join(backend, "node_modules/.bin/tsc"), ["-p", "tsconfig.build.json", "--outDir", out], { cwd: backend, stdio: "inherit" });
fs.writeFileSync(path.join(out, "package.json"), '{"type":"module"}');

const mongod = await MongoMemoryServer.create({ instance: { port: MONGO_PORT, launchTimeout: 60_000 } });
const api = spawn(process.execPath, [path.join(out, "server.js")], {
  cwd: out, // there is no .env here
  env: {
    PATH: process.env.PATH,
    NODE_ENV: "development",
    PORT: String(API_PORT),
    MONGO_URI: mongod.getUri("e2e"),
    REDIS_URL,
    QUEUE_PREFIX: `e2e-${randomBytes(4).toString("hex")}`,
    ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    CLIENT_ORIGIN: `http://localhost:${WEB_PORT}`,
    ALLOW_PRIVATE_TARGETS: "true", // the watched API and the webhook receiver run on this machine
    DEMO_URL: `http://localhost:${API_PORT}`,
    EMAIL_PROVIDER: "log",
  },
  stdio: ["ignore", "pipe", "inherit"],
});
const log = fs.createWriteStream(API_LOG);
api.stdout.pipe(log);
api.stdout.pipe(process.stdout);

const stop = () => api.kill("SIGTERM");
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
api.on("exit", async (code) => {
  await mongod.stop();
  process.exit(code ?? 1);
});
