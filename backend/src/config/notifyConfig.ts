// Settings for email and alerts. Read from the environment on each call (the values are
// validated at startup by env.ts), so tests can change them.

export type EmailProvider = 'brevo' | 'resend' | 'log' | 'none';

export interface MailConfig {
  provider: EmailProvider;
  apiKey?: string;
  from?: string;
  fromName: string;
}

export function mailConfig(env: NodeJS.ProcessEnv = process.env): MailConfig {
  const configured = env.EMAIL_PROVIDER as EmailProvider | undefined;
  return {
    provider: configured ?? (env.NODE_ENV === 'production' ? 'none' : 'log'),
    apiKey: env.EMAIL_API_KEY || undefined,
    from: env.EMAIL_FROM || undefined,
    fromName: env.EMAIL_FROM_NAME || 'API Sentinel',
  };
}

/** The frontend's public address, with no trailing slash. Links in emails start with it. */
export function appUrl(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.APP_URL?.trim();
  const first = (env.CLIENT_ORIGIN || 'http://localhost:3000').split(',')[0]!.trim();
  return (explicit || first).replace(/\/+$/, '');
}

/** Who hears about a page ping (routes/ping.route.ts). Unset = pings do nothing. */
export function pingEmail(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.PING_EMAIL?.trim() || undefined;
}

const DEFAULT_ALERT_EMAILS_PER_DAY = 20;

/** Alert emails one account may be sent in 24 hours. */
export function maxAlertEmailsPerDay(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.MAX_ALERT_EMAILS_PER_USER_PER_DAY;
  if (raw === undefined || raw === '') return DEFAULT_ALERT_EMAILS_PER_DAY;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : DEFAULT_ALERT_EMAILS_PER_DAY;
}

/** Alert channels one account may have. */
export const MAX_CHANNELS_PER_USER = 10;
