const DEFAULT_MAX_MONITORS_PER_USER = 10;

/** How many monitors one account may have. Read on each call so tests can change it. */
export function maxMonitorsPerUser(): number {
  const value = Number(process.env.MAX_MONITORS_PER_USER);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_MAX_MONITORS_PER_USER;
}
