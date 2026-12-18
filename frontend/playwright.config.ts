import { defineConfig } from "@playwright/test";
import { API_PORT, WEB_PORT } from "./e2e/ports.mjs";

const web = `http://localhost:${WEB_PORT}`;
const api = `http://localhost:${API_PORT}`;

// Needs a Redis at TEST_REDIS_URL (default redis://127.0.0.1:6380), like the backend tests.
export default defineConfig({
  testDir: "./e2e",
  outputDir: "./e2e/.tmp/results",
  fullyParallel: true,
  workers: 4,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: {
    baseURL: web,
    actionTimeout: 15_000,
    viewport: { width: 1280, height: 900 },
    timezoneId: "Asia/Kolkata",
    locale: "en-US",
    trace: "retain-on-failure",
    launchOptions: { args: ["--enable-unsafe-swiftshader"] },
  },
  webServer: [
    { command: "node e2e/api.mjs", url: `${api}/health`, timeout: 180_000, gracefulShutdown: { signal: "SIGTERM", timeout: 15_000 } },
    {
      // A build remembers BACKEND_URL, so only CI makes one; locally the app's own .next is left alone.
      command: process.env.CI ? `next build && next start -p ${WEB_PORT}` : `next dev -p ${WEB_PORT}`,
      url: `${web}/login`,
      timeout: 180_000,
      env: { BACKEND_URL: api, NEXT_PUBLIC_STREAM_URL: api, PATH: `node_modules/.bin:${process.env.PATH}` },
    },
  ],
});
