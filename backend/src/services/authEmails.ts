import { renderLetter } from './emailLayout.js';
import type { Email } from './mail.service.js';

// These two emails never include the account's name. Anyone can sign up with somebody else's address, so a
// name here would let a stranger choose text that we then send to that address.

export function verificationEmail(to: string, link: string): Email {
  return {
    to,
    subject: 'Confirm your email for API Sentinel',
    ...renderLetter({
      preview: 'One click, then alerts can reach you here.',
      tone: 'info',
      headline: 'Confirm your email address',
      paragraphs: ['Once this address is confirmed, we can email you when one of your APIs goes down.', 'The link works for 24 hours.'],
      button: { label: 'Confirm email', link },
      after: 'If you did not create an account, you can ignore this email.',
      reason: 'Sent because someone signed up to API Sentinel with this address.',
    }),
  };
}

export function passwordResetEmail(to: string, link: string): Email {
  return {
    to,
    subject: 'Reset your API Sentinel password',
    ...renderLetter({
      preview: 'The link works once, for one hour.',
      tone: 'info',
      headline: 'Choose a new password',
      paragraphs: [
        'Someone asked to reset the password for this account. If it was you, choose a new one now. This signs you out everywhere.',
        'The link works once, for one hour.',
      ],
      button: { label: 'Choose a new password', link },
      after: 'If this was not you, ignore this email. Your password stays as it is.',
      reason: 'Sent because a password reset was requested for this address.',
    }),
  };
}
