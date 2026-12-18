import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appUrl, mailConfig, maxAlertEmailsPerDay } from '../src/config/notifyConfig.js';
import { DeliveryError, DeliverySkipped } from '../src/services/deliveryError.js';
import { sendEmail } from '../src/services/mail.service.js';
import { discordPayload, emailFor, formatDuration, slackPayload } from '../src/services/alertMessages.js';
import type { AlertContent } from '../src/services/alertMessages.js';

const email = { to: 'ada@example.com', subject: 'Hi', text: 'text', html: '<p>html</p>' };
const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(new Response('{}', { status: 201 }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('EMAIL_API_KEY', 'secret-key');
  vi.stubEnv('EMAIL_FROM', 'alerts@sentinel.test');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('sendEmail', () => {
  it('calls the Brevo HTTP API with the key in a header', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'brevo');
    await sendEmail(email);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(init.headers['api-key']).toBe('secret-key');
    expect(JSON.parse(init.body)).toMatchObject({
      sender: { email: 'alerts@sentinel.test' },
      to: [{ email: 'ada@example.com' }],
      subject: 'Hi',
      htmlContent: '<p>html</p>',
      textContent: 'text',
    });
  });

  it('calls the Resend HTTP API with a bearer token', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'resend');
    await sendEmail(email);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers.authorization).toBe('Bearer secret-key');
    expect(JSON.parse(init.body).from).toBe('API Sentinel <alerts@sentinel.test>');
  });

  it('skips when no provider is set up, and prints in development', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'none');
    await expect(sendEmail(email)).rejects.toBeInstanceOf(DeliverySkipped);

    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.stubEnv('EMAIL_PROVIDER', 'log');
    await sendEmail(email);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('ada@example.com'));
    expect(fetchMock).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('separates problems worth retrying from ones that are not', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'brevo');
    const outcome = async () => sendEmail(email).then(() => null, (e: DeliveryError) => e.retryable);

    fetchMock.mockResolvedValueOnce(new Response('', { status: 500 }));
    expect(await outcome()).toBe(true);
    fetchMock.mockResolvedValueOnce(new Response('', { status: 429 }));
    expect(await outcome()).toBe(true);
    fetchMock.mockRejectedValueOnce(new Error('ECONNRESET'));
    expect(await outcome()).toBe(true);
    fetchMock.mockResolvedValueOnce(new Response('invalid key', { status: 401 }));
    expect(await outcome()).toBe(false);
  });

  it('does not put the API key in an error message', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'brevo');
    fetchMock.mockResolvedValueOnce(new Response('nope', { status: 401 }));
    const error = await sendEmail(email).catch((e: Error) => e);
    expect((error as Error).message).not.toContain('secret-key');
  });
});

describe('settings', () => {
  it('defaults to console emails in development and none in production', () => {
    expect(mailConfig({}).provider).toBe('log');
    expect(mailConfig({ NODE_ENV: 'production' }).provider).toBe('none');
    expect(mailConfig({ NODE_ENV: 'production', EMAIL_PROVIDER: 'brevo' }).provider).toBe('brevo');
  });

  it('builds links from APP_URL, or the first allowed origin', () => {
    expect(appUrl({})).toBe('http://localhost:3000');
    expect(appUrl({ CLIENT_ORIGIN: 'https://a.example.com/, https://b.example.com' })).toBe('https://a.example.com');
    expect(appUrl({ CLIENT_ORIGIN: 'https://a.example.com', APP_URL: 'https://app.example.com/' })).toBe('https://app.example.com');
  });

  it('reads the daily email limit', () => {
    expect(maxAlertEmailsPerDay({})).toBe(20);
    expect(maxAlertEmailsPerDay({ MAX_ALERT_EMAILS_PER_USER_PER_DAY: '0' })).toBe(0);
    expect(maxAlertEmailsPerDay({ MAX_ALERT_EMAILS_PER_USER_PER_DAY: 'x' })).toBe(20);
  });
});

describe('alert messages', () => {
  const content: AlertContent = {
    kind: 'incident_opened',
    deliveryId: 'd1',
    monitorName: '<script>alert(1)</script> & co',
    cause: '<img src=x onerror=alert(1)>',
    startedAt: new Date('2026-01-01T12:00:00Z'),
    link: 'https://app.example.com/dashboard/incidents/1',
  };

  it('escapes monitor names and error text in the HTML email', () => {
    const { html, subject } = emailFor(content, 'ada@example.com');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;');
    expect(subject.startsWith('[Down]')).toBe(true);
  });

  it('describes how long an outage lasted', () => {
    expect(formatDuration(20_000)).toBe('under a minute');
    expect(formatDuration(5 * 60_000)).toBe('5 minutes');
    expect(formatDuration(135 * 60_000)).toBe('2 hours 15 min');
  });

  it('keeps long text from a monitored site short', () => {
    const long = { ...content, cause: 'x'.repeat(5000) };
    expect(JSON.stringify(discordPayload(long)).length).toBeLessThan(1500);
    expect(JSON.stringify(slackPayload(long)).length).toBeLessThan(1500);
  });
});
