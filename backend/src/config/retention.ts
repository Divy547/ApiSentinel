const DEFAULT_LOG_RETENTION_DAYS = 7;

/** How many days of raw check logs are kept once expiry is on. */
export function logRetentionDays(env: NodeJS.ProcessEnv = process.env): number {
  const value = Number(env.LOG_RETENTION_DAYS);
  return Number.isInteger(value) && value >= 2 && value <= 90 ? value : DEFAULT_LOG_RETENTION_DAYS;
}
