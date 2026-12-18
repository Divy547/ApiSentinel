import path from "node:path";

// Odd ports, so a development server on the usual ones is left alone.
export const MONGO_PORT = 27599;
export const API_PORT = 3199;
export const WEB_PORT = 3198;
export const REDIS_URL = process.env.TEST_REDIS_URL || "redis://127.0.0.1:6380";
export const API_LOG = path.resolve("e2e/.tmp/api.log"); // everything is started from frontend/
