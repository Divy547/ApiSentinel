import { escapeHtml } from '../utils/format.js';

/**
 * The one layout every email uses: a short letter. Inline styles and tables, no images and no web fonts,
 * because many inboxes drop those. Nothing is bold: the colour of the headline says what kind of news it is.
 * All text passed in is plain text and is escaped here.
 */
export type Tone = 'down' | 'ok' | 'warning' | 'info';

export interface Letter {
  /** The line an inbox shows after the subject. */
  preview: string;
  tone: Tone;
  greeting?: string;
  headline: string;
  paragraphs: string[];
  /** An address or a request, set in a fixed-width font. */
  code?: string;
  button: { label: string; link: string };
  /** What happens next, below the button. */
  after?: string;
  /** Why this was sent, and where to change that. */
  reason: string;
  reasonLink?: { label: string; link: string };
}

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "Consolas,Menlo,'Courier New',monospace";
/** Contrast of at least 4.5:1 on the white (first) and petrol (second) backgrounds. */
const TONES: Record<Tone, [light: string, dark: string]> = {
  down: ['#B3261E', '#FF9C97'],
  ok: ['#14724A', '#5FD39A'],
  warning: ['#715400', '#F2CF4A'],
  info: ['#0B6472', '#A9DCE8'],
};

/** Lets a long address break after a slash or before a query, instead of in the middle of a word. */
const breakable = (escaped: string) => escaped.replace(/(?<![/:])\/(?!\/)/g, '/<wbr>').replace(/\?/g, '<wbr>?');

// Inboxes that follow the system theme (Apple Mail, some Outlooks) use this; the others show the light version.
const darkStyles = (tone: Tone) =>
  `@media (prefers-color-scheme:dark){.page{background:#07272C!important}.ink,.code{color:#EAF6F6!important}.body{color:#D3E5E8!important}` +
  `.muted{color:#A9C8CC!important}.link{color:#A9DCE8!important}.rule{border-color:#2A5861!important}.tone{color:${TONES[tone][1]}!important}}`;

export function renderLetter(letter: Letter): { html: string; text: string } {
  const e = escapeHtml;
  const row = (inner: string, padding: string, extra = '') => `<tr><td${extra} style="padding:${padding}">${inner}</td></tr>`;
  const paragraph = (text: string, margin = '12px 0 0') =>
    `<p class="body" style="margin:${margin};font-size:17px;line-height:1.55;color:#2D4C53;overflow-wrap:anywhere">${e(text)}</p>`;
  const link = (label: string, href: string) => `<a class="link" href="${e(href)}" style="color:#0B6472;text-decoration:underline;overflow-wrap:anywhere">${label}</a>`;
  const small = (inner: string) => `<p class="muted" style="margin:0 0 8px;font-size:13px;line-height:1.55;color:#45666C">${inner}</p>`;

  const html =
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${e(letter.headline)}</title>` +
    `<style>${darkStyles(letter.tone)}</style></head><body class="page" style="margin:0;padding:0;background:#FFFFFF">` +
    // The blank characters after it stop the inbox from filling the preview with the text below.
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${e(letter.preview)}${'&#8199;&#847; '.repeat(60)}</div>` +
    `<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#FFFFFF;font-family:${FONT};font-weight:400"><tr><td align="center" style="padding:32px 12px">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;text-align:left">` +
    row(
      `<span style="display:inline-block;width:14px;height:14px;background:#FFB285;border-radius:4px;vertical-align:-1px"></span>` +
        `<span class="ink" style="padding-left:9px;font-size:16px;color:#08323A">API Sentinel</span>`,
      '0 12px 28px'
    ) +
    row(
      (letter.greeting ? paragraph(letter.greeting, '0 0 14px') : '') +
        `<h1 class="tone" style="margin:0;font-size:24px;line-height:1.3;font-weight:400;color:${TONES[letter.tone][0]};overflow-wrap:anywhere">${e(letter.headline)}</h1>` +
        letter.paragraphs.map((text) => paragraph(text)).join('') +
        (letter.code ? `<p class="code" style="margin:14px 0 0;font-family:${MONO};font-size:14px;line-height:1.5;color:#08323A;overflow-wrap:anywhere">${breakable(e(letter.code))}</p>` : ''),
      '0 12px 24px'
    ) +
    row(
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#FFB285" style="background:#FFB285;border-radius:8px">` +
        `<a href="${e(letter.button.link)}" style="display:inline-block;padding:14px 26px;font-size:16px;font-weight:400;color:#08323A;text-decoration:none">${e(letter.button.label)}</a></td></tr></table>`,
      '0 12px 24px'
    ) +
    row((letter.after ? paragraph(letter.after, '0 0 18px') : '') + paragraph('API Sentinel', '0'), '0 12px 26px') +
    `<tr><td class="rule" style="padding:16px 12px 0;border-top:1px solid #D7E4E6">` +
    small(`Button not working? Open ${link(breakable(e(letter.button.link)), letter.button.link)}`) +
    small(e(letter.reason) + (letter.reasonLink ? ` ${link(e(letter.reasonLink.label), letter.reasonLink.link)}` : '')) +
    `</td></tr></table></td></tr></table></body></html>`;

  const text = [
    letter.greeting,
    letter.headline,
    ...letter.paragraphs,
    letter.code,
    `${letter.button.label}: ${letter.button.link}`,
    letter.after,
    'API Sentinel',
    letter.reason + (letter.reasonLink ? ` ${letter.reasonLink.label}: ${letter.reasonLink.link}` : ''),
  ]
    .filter(Boolean)
    .join('\n\n');

  return { html, text };
}
