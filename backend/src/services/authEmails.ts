import type { Email } from './mail.service.js';

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function build(to: string, subject: string, intro: string, button: string, link: string, outro: string): Email {
  return {
    to,
    subject,
    text: `${intro}\n\n${link}\n\n${outro}`,
    html:
      `<div style="font-family:system-ui,sans-serif;max-width:520px"><p>${escapeHtml(intro)}</p>` +
      `<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 16px;background:#111827;color:#fff;border-radius:6px;text-decoration:none">${escapeHtml(button)}</a></p>` +
      `<p style="color:#555">${escapeHtml(outro)}</p></div>`,
  };
}

export function verificationEmail(to: string, link: string): Email {
  return build(
    to,
    'Confirm your email for API Sentinel',
    'Confirm this address to receive alerts from API Sentinel. The link works for 24 hours.',
    'Confirm email',
    link,
    'If you did not create an account, you can ignore this email.'
  );
}

export function passwordResetEmail(to: string, link: string): Email {
  return build(
    to,
    'Reset your API Sentinel password',
    'Someone asked to reset the password for this account. The link works for one hour and only once.',
    'Choose a new password',
    link,
    'If this was not you, ignore this email: your password stays as it is.'
  );
}
