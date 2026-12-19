import path from "node:path";

// Odd ports, so a development server on the usual ones is left alone. E2E_PORT_OFFSET=100 moves all three,
// for running the tests while e2e/api.mjs is already in use by hand.
const offset = Number(process.env.E2E_PORT_OFFSET || 0);
export const MONGO_PORT = 27599 + offset;
export const API_PORT = 3199 + offset;
export const WEB_PORT = 3198 + offset;
export const REDIS_URL = process.env.TEST_REDIS_URL || "redis://127.0.0.1:6380";
export const API_LOG = path.resolve(`e2e/.tmp/api${offset || ""}.log`); // everything is started from frontend/
