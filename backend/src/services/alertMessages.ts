import { appUrl } from '../config/notifyConfig.js';
import { formatTime } from '../utils/format.js';
import { renderLetter } from './emailLayout.js';
import type { Letter } from './emailLayout.js';
import type { Email } from './mail.service.js';

export interface AlertContent {
  kind: 'incident_opened' | 'incident_resolved' | 'test_alert' | 'ssl_expiring';
  deliveryId: string;
  monitorName: string;
  monitorId?: string;
  incidentId?: string;
  /** Why the first check failed. Text from the monitored site is untrusted: escape it wherever it goes. */
  cause?: string;
  startedAt?: Date;
  openedAt?: Date;
  resolvedAt?: Date;
  /** ssl_expiring: when the certificate expires, and the whole days left when this was sent. */
  certExpiresAt?: Date;
  daysLeft?: number;
  /** The request, for example "GET api.example.com/health". Only used in emails, which go to the owner alone. */
  target?: string;
  /** How many failures in a row open an incident for this monitor. */
  failures?: number;
  /** The account's time zone. Times are written in it; UTC when there is none. */
  timeZone?: string | null;
  /** The account's name, for the greeting in emails. */
  recipientName?: string | null;
  /** Where to see this in the app. */
  link: string;
}

const MAX_TEXT = 300;

const clip = (text: string, max = MAX_TEXT) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function formatDuration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${hours} hour${hours === 1 ? '' : 's'}${rest ? ` ${rest} min` : ''}`;
}

// Slack treats &, < and > as control characters in message text.
const escapeSlack = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function expiryPhrase(daysLeft: number | undefined): string {
  if (daysLeft === undefined) return 'expires soon';
  if (daysLeft <= 0) return 'expires today or has expired';
  return `expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`;
}

export function title(c: AlertContent): string {
  switch (c.kind) {
    case 'incident_opened':
      return `${clip(c.monitorName, 80)} is down`;
    case 'incident_resolved':
      return `${clip(c.monitorName, 80)} has recovered`;
    case 'test_alert':
      return `Test alert for ${clip(c.monitorName, 80)}`;
    case 'ssl_expiring':
      return `${clip(c.monitorName, 80)}: certificate ${expiryPhrase(c.daysLeft)}`;
  }
}

/** The facts of the alert as lines of plain text. */
function facts(c: AlertContent): { label: string; value: string }[] {
  const lines: { label: string; value: string }[] = [];
  if (c.kind === 'test_alert') {
    lines.push({ label: 'What', value: 'This is a test. Nothing is wrong with your monitor.' });
    return lines;
  }
  if (c.kind === 'ssl_expiring') {
    if (c.certExpiresAt) lines.push({ label: 'Expires', value: formatTime(c.certExpiresAt, c.timeZone) });
    lines.push({ label: 'What', value: 'Renew the certificate before then, or visitors and API clients will see security errors and checks will fail.' });
    return lines;
  }
  if (c.cause) lines.push({ label: 'Cause', value: clip(c.cause) });
  if (c.startedAt) lines.push({ label: 'Started', value: formatTime(c.startedAt, c.timeZone) });
  if (c.kind === 'incident_resolved' && c.resolvedAt && c.startedAt) {
    lines.push({ label: 'Recovered', value: formatTime(c.resolvedAt, c.timeZone) });
    lines.push({ label: 'Down for', value: formatDuration(c.resolvedAt.getTime() - c.startedAt.getTime()) });
  }
  return lines;
}

/** "GET api.example.com/health" for a monitor: no query string and no login part, which can hold secrets. */
export function requestLine(method: string, url: string): string | undefined {
  try {
    const { host, pathname } = new URL(url);
    return clip(`${method} ${host}${pathname === '/' ? '' : pathname}`, 160);
  } catch {
    return undefined;
  }
}

function letterFor(c: AlertContent): Letter {
  const name = clip(c.monitorName, 80);
  const changeAlerts = { label: 'Change your alerts', link: `${appUrl()}/dashboard/alerts` };
  const firstName = c.recipientName?.trim().split(/\s+/)[0];
  const base = {
    greeting: firstName ? `Hi ${firstName},` : undefined,
    headline: title(c),
    code: c.target,
    reason: `You get this because email alerts are on for ${name}.`,
    reasonLink: changeAlerts,
  };
  const cause = c.cause ? `What went wrong: ${clip(c.cause)}` : undefined;
  const present = (lines: (string | undefined)[]) => lines.filter((line): line is string => Boolean(line));

  switch (c.kind) {
    case 'incident_opened': {
      const n = c.failures ?? 0;
      return {
        ...base,
        tone: 'down',
        preview: present([c.cause && clip(c.cause, 100), c.startedAt && `Since ${formatTime(c.startedAt, c.timeZone)}`]).join('. '),
        paragraphs: present([
          n > 1 ? `${n} checks in a row failed, so we opened an incident.` : 'A check failed, so we opened an incident.',
          cause,
          c.startedAt && `Down since ${formatTime(c.startedAt, c.timeZone)}`,
        ]),
        button: { label: 'View the incident', link: c.link },
        after: 'We keep checking, and will email you once when it recovers.',
      };
    }
    case 'incident_resolved': {
      const lasted = c.startedAt && c.resolvedAt ? formatDuration(c.resolvedAt.getTime() - c.startedAt.getTime()) : undefined;
      return {
        ...base,
        tone: 'ok',
        preview: lasted ? `It was down for ${lasted}.` : 'It answers again.',
        paragraphs: present([
          `${lasted ? `It was down for ${lasted}. ` : ''}You do not need to do anything.`,
          cause,
          c.startedAt && `Went down: ${formatTime(c.startedAt, c.timeZone)}`,
          c.resolvedAt && `Back since: ${formatTime(c.resolvedAt, c.timeZone)}`,
        ]),
        button: { label: 'View the incident', link: c.link },
        after: 'The full timeline stays on the incident page.',
      };
    }
    case 'ssl_expiring':
      return {
        ...base,
        tone: 'warning',
        preview: 'Renew it before then, or your API will stop working for its users.',
        paragraphs: present([
          'Renew the certificate before then. After that, browsers and API clients will refuse to connect and your checks will fail.',
          c.certExpiresAt && `Expires: ${formatTime(c.certExpiresAt, c.timeZone)}`,
        ]),
        button: { label: 'View this API', link: c.link },
        reason: `You get this because certificate warnings are on for ${name}.`,
      };
    case 'test_alert':
      return {
        ...base,
        tone: 'info',
        preview: 'Email alerts work. Nothing is wrong with your API.',
        paragraphs: ['Nothing is wrong. You asked for a test, and it reached you. A real alert comes to this same address.'],
        button: { label: 'View your alerts', link: c.link },
        after: 'Did it land in spam? Mark it as not spam, so that real alerts reach your inbox.',
        reason: 'You get this because you pressed "Send test alert".',
      };
  }
}

export function emailFor(c: AlertContent, to: string): Email {
  return { to, subject: title(c).replace(/\s+/g, ' '), ...renderLetter(letterFor(c)) };
}

const COLORS = { incident_opened: 0xb91c1c, incident_resolved: 0x15803d, test_alert: 0x6b7280, ssl_expiring: 0xb45309 } as const;

/** Discord: one embed. `allowed_mentions` stops a monitor name or error text from pinging anyone. */
export function discordPayload(c: AlertContent) {
  return {
    username: 'API Sentinel',
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: title(c),
        url: c.link,
        color: COLORS[c.kind],
        fields: facts(c).map((l) => ({ name: l.label, value: l.value, inline: false })),
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

/** Slack: an incoming-webhook message with a plain-text fallback and one block. */
export function slackPayload(c: AlertContent) {
  const body = facts(c)
    .map((l) => `*${l.label}:* ${escapeSlack(l.value)}`)
    .join('\n');
  return {
    text: escapeSlack(title(c)),
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: clip(title(c), 140) } },
      { type: 'section', text: { type: 'mrkdwn', text: `${body}\n<${c.link}|Open in API Sentinel>` } },
    ],
  };
}

/** Custom webhooks: stable machine-readable JSON. Documented in docs/alerts.md; keep it backward compatible. */
export function webhookPayload(c: AlertContent) {
  return {
    event:
      c.kind === 'incident_opened' ? 'incident.opened' : c.kind === 'incident_resolved' ? 'incident.resolved' : c.kind === 'ssl_expiring' ? 'certificate.expiring' : 'test',
    deliveryId: c.deliveryId,
    monitor: { id: c.monitorId ?? null, name: c.monitorName },
    incident: c.incidentId
      ? {
          id: c.incidentId,
          status: c.kind === 'incident_resolved' ? 'resolved' : 'open',
          cause: c.cause ?? null,
          startedAt: c.startedAt?.toISOString() ?? null,
          openedAt: c.openedAt?.toISOString() ?? null,
          resolvedAt: c.resolvedAt?.toISOString() ?? null,
        }
      : null,
    certificate:
      c.kind === 'ssl_expiring'
        ? { expiresAt: c.certExpiresAt?.toISOString() ?? null, daysLeft: c.daysLeft ?? null }
        : null,
    url: c.link,
    sentAt: new Date().toISOString(),
  };
}
