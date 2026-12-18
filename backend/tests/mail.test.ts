import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appUrl, mailConfig, maxAlertEmailsPerDay } from '../src/config/notifyConfig.js';
import { DeliveryError, DeliverySkipped } from '../src/services/deliveryError.js';
import { sendEmail } from '../src/services/mail.service.js';
import { discordPayload, emailFor, formatDuration, requestLine, slackPayload, webhookPayload } from '../src/services/alertMessages.js';
import { passwordResetEmail, verificationEmail } from '../src/services/authEmails.js';
import { formatTime } from '../src/utils/format.js';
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
    expect(subject).toMatch(/is down$/);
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

describe('times in messages', () => {
  const at = new Date('2026-12-19T14:12:00Z');
  it('uses the account time zone and always names it', () => {
    expect(formatTime(at, 'Asia/Kolkata')).toBe('19 Dec 2026, 7:42 PM (GMT+5:30)');
    expect(formatTime(at, 'America/New_York')).toBe('19 Dec 2026, 9:12 AM (GMT-5)');
    expect(formatTime(new Date('2026-12-19T18:35:00Z'), 'Asia/Kolkata')).toBe('20 Dec 2026, 12:05 AM (GMT+5:30)');
    expect(formatTime(new Date('2026-06-30T12:00:00Z'), 'Europe/London')).toBe('30 Jun 2026, 1:00 PM (GMT+1)');
  });
  it('falls back to UTC for no zone or one it does not know', () => {
    expect(formatTime(at)).toBe('19 Dec 2026, 2:12 PM (UTC)');
    expect(formatTime(at, null)).toBe('19 Dec 2026, 2:12 PM (UTC)');
    expect(formatTime(at, 'Mars/Olympus')).toBe('19 Dec 2026, 2:12 PM (UTC)');
  });
});

describe('the letter layout', () => {
  const base: AlertContent = {
    kind: 'incident_opened', deliveryId: 'd1', monitorName: 'Payments API', cause: 'HTTP 503', failures: 3,
    startedAt: new Date('2026-12-19T14:12:00Z'), resolvedAt: new Date('2026-12-19T14:29:00Z'),
    certExpiresAt: new Date('2026-12-26T12:00:00Z'), daysLeft: 7,
    target: 'GET api.example.com/v1/health', recipientName: 'Asha Menon', timeZone: 'Asia/Kolkata',
    link: 'https://app.example.com/dashboard/incidents/1',
  };
  const kinds = ['incident_opened', 'incident_resolved', 'ssl_expiring', 'test_alert'] as const;
  const all = [
    ...kinds.map((kind) => [kind, emailFor({ ...base, kind }, 'ada@example.com')] as const),
    ['verify', verificationEmail('ada@example.com', 'https://app.example.com/verify-email?token=a&b')] as const,
    ['reset', passwordResetEmail('ada@example.com', 'https://app.example.com/reset-password?token=a&b')] as const,
  ];

  it.each(all)('%s: nothing is bold, nothing is loaded from elsewhere, and the link is in both versions', (_kind, mail) => {
    expect(mail.html).not.toMatch(/<(b|strong|img|link|script)\b/i);
    expect(mail.html).not.toMatch(/font-weight:\s*(?!400)/);
    expect(mail.html).not.toMatch(/url\(/);
    expect(mail.html).toContain('href="https://app.example.com/');
    expect(mail.text).toContain('https://app.example.com/');
    expect(mail.text).not.toMatch(/<\w+/);
  });

  it('tells the story of an outage in the reader\'s time', () => {
    const down = emailFor(base, 'ada@example.com');
    expect(down.subject).toBe('Payments API is down');
    expect(down.text).toContain('Hi Asha,');
    expect(down.text).toContain('3 checks in a row failed');
    expect(down.text).toContain('What went wrong: HTTP 503');
    expect(down.text).toContain('Down since 19 Dec 2026, 7:42 PM (GMT+5:30)');
    expect(down.text).toContain('GET api.example.com/v1/health');
    const up = emailFor({ ...base, kind: 'incident_resolved' }, 'ada@example.com');
    expect(up.text).toContain('It was down for 17 minutes.');
    expect(up.text).toContain('Back since: 19 Dec 2026, 7:59 PM (GMT+5:30)');
  });

  it('works without a name, a zone, a cause or a request', () => {
    const mail = emailFor({ kind: 'incident_opened', deliveryId: 'd', monitorName: 'Shop', link: 'https://app.example.com/x' }, 'ada@example.com');
    expect(mail.text).not.toMatch(/undefined|null|Hi /);
    expect(mail.html).not.toMatch(/undefined|>null/);
  });

  it('escapes the name and every other text it is given', () => {
    const mail = emailFor({ ...base, recipientName: '<b>Bob</b>', target: 'GET x/<i>', monitorName: '"><script>' }, 'ada@example.com');
    expect(mail.html).not.toMatch(/<b>|<i>|<script/);
    expect(mail.html).toContain('Hi &lt;b&gt;Bob&lt;/b&gt;');
  });

  it('shows the request without its query or login, which can hold secrets', () => {
    expect(requestLine('GET', 'https://user:pw@api.example.com:8443/v1/health?token=secret#x')).toBe('GET api.example.com:8443/v1/health');
    expect(requestLine('GET', 'https://api.example.com')).toBe('GET api.example.com');
    expect(requestLine('GET', 'not a url')).toBeUndefined();
  });

  it('does not send the name or the request to chat or webhooks', () => {
    for (const payload of [discordPayload(base), slackPayload(base), webhookPayload(base)]) {
      const sent = JSON.stringify(payload);
      expect(sent).not.toContain('Asha');
      expect(sent).not.toContain('v1/health');
    }
    expect(JSON.stringify(slackPayload(base))).toContain('7:42 PM (GMT+5:30)');
    expect(webhookPayload(base).incident).toBeNull(); // unchanged shape: no incident id was given
  });
});
