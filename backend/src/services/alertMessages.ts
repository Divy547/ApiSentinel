import type { Email } from './mail.service.js';

export interface AlertContent {
  kind: 'incident_opened' | 'incident_resolved' | 'test_alert';
  deliveryId: string;
  monitorName: string;
  monitorId?: string;
  incidentId?: string;
  /** Why the first check failed. Text from the monitored site is untrusted: escape it wherever it goes. */
  cause?: string;
  startedAt?: Date;
  openedAt?: Date;
  resolvedAt?: Date;
  /** Where to see this in the app. */
  link: string;
}

const MAX_TEXT = 300;

const clip = (text: string, max = MAX_TEXT) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function formatTime(date: Date): string {
  return `${date.toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}

export function formatDuration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${hours} hour${hours === 1 ? '' : 's'}${rest ? ` ${rest} min` : ''}`;
}

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// Slack treats &, < and > as control characters in message text.
const escapeSlack = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function title(c: AlertContent): string {
  switch (c.kind) {
    case 'incident_opened':
      return `${clip(c.monitorName, 80)} is down`;
    case 'incident_resolved':
      return `${clip(c.monitorName, 80)} has recovered`;
    case 'test_alert':
      return `Test alert for ${clip(c.monitorName, 80)}`;
  }
}

/** The facts of the alert as lines of plain text. */
function facts(c: AlertContent): { label: string; value: string }[] {
  const lines: { label: string; value: string }[] = [];
  if (c.kind === 'test_alert') {
    lines.push({ label: 'What', value: 'This is a test. Nothing is wrong with your monitor.' });
    return lines;
  }
  if (c.cause) lines.push({ label: 'Cause', value: clip(c.cause) });
  if (c.startedAt) lines.push({ label: 'Started', value: formatTime(c.startedAt) });
  if (c.kind === 'incident_resolved' && c.resolvedAt && c.startedAt) {
    lines.push({ label: 'Recovered', value: formatTime(c.resolvedAt) });
    lines.push({ label: 'Down for', value: formatDuration(c.resolvedAt.getTime() - c.startedAt.getTime()) });
  }
  return lines;
}

export function emailFor(c: AlertContent, to: string): Email {
  const heading = title(c);
  const lines = facts(c);
  const text = [heading, '', ...lines.map((l) => `${l.label}: ${l.value}`), '', `Details: ${c.link}`].join('\n');
  const rows = lines
    .map((l) => `<tr><td style="padding:2px 12px 2px 0;color:#555">${escapeHtml(l.label)}</td><td>${escapeHtml(l.value)}</td></tr>`)
    .join('');
  const color = c.kind === 'incident_opened' ? '#b91c1c' : c.kind === 'incident_resolved' ? '#15803d' : '#374151';
  const html =
    `<div style="font-family:system-ui,sans-serif;max-width:520px">` +
    `<h2 style="color:${color};margin:0 0 12px">${escapeHtml(heading)}</h2>` +
    `<table style="border-collapse:collapse">${rows}</table>` +
    `<p><a href="${escapeHtml(c.link)}">Open in API Sentinel</a></p></div>`;
  const prefix = c.kind === 'incident_opened' ? '[Down]' : c.kind === 'incident_resolved' ? '[Recovered]' : '[Test]';
  return { to, subject: `${prefix} ${clip(c.monitorName, 80)}`, text, html };
}

const COLORS = { incident_opened: 0xb91c1c, incident_resolved: 0x15803d, test_alert: 0x6b7280 } as const;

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
    event: c.kind === 'incident_opened' ? 'incident.opened' : c.kind === 'incident_resolved' ? 'incident.resolved' : 'test',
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
    url: c.link,
    sentAt: new Date().toISOString(),
  };
}
