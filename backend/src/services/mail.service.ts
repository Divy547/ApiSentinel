import { mailConfig } from '../config/notifyConfig.js';
import { DeliveryError, DeliverySkipped } from './deliveryError.js';

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
}

const SEND_TIMEOUT_MS = 10_000;

/** 429 and 5xx are the provider's trouble and pass with time; any other 4xx is a request that will never be accepted. */
function failureFor(provider: string, status: number, detail: string): DeliveryError {
  const retryable = status === 429 || status >= 500;
  return new DeliveryError(`${provider} answered HTTP ${status}${detail ? `: ${detail.slice(0, 200)}` : ''}`, retryable);
}

async function post(provider: string, url: string, headers: Record<string, string>, body: unknown): Promise<void> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch (err) {
    // No answer: a network problem or a timeout. Worth another try.
    throw new DeliveryError(`${provider} could not be reached: ${err instanceof Error ? err.message : 'network error'}`, true);
  }
  if (!response.ok) throw failureFor(provider, response.status, await response.text().catch(() => ''));
}

/**
 * Sends one email through the configured provider's HTTP API (not SMTP: free hosts block
 * those ports). Throws DeliverySkipped when no provider is set up, and DeliveryError otherwise.
 */
export async function sendEmail(email: Email): Promise<void> {
  const config = mailConfig();
  switch (config.provider) {
    case 'none':
      throw new DeliverySkipped('Email is not set up on this server');
    case 'log':
      // Development only (env.ts refuses this in production): the links in these emails are credentials.
      console.log(`[email to ${email.to}] ${email.subject}\n${email.text}`);
      return;
    case 'brevo':
      return post(
        'Brevo',
        'https://api.brevo.com/v3/smtp/email',
        { 'api-key': config.apiKey! },
        {
          sender: { name: config.fromName, email: config.from },
          to: [{ email: email.to }],
          subject: email.subject,
          htmlContent: email.html,
          textContent: email.text,
        }
      );
    case 'resend':
      return post(
        'Resend',
        'https://api.resend.com/emails',
        { authorization: `Bearer ${config.apiKey}` },
        {
          from: `${config.fromName} <${config.from}>`,
          to: [email.to],
          subject: email.subject,
          html: email.html,
          text: email.text,
        }
      );
  }
}
