# Alerts

When a monitor's incident opens, and again when it recovers, API Sentinel sends one message to each
channel the monitor uses. Messages go through their own queue (`notifications`), apart from the
checks, so a slow provider never delays a check.

## How a message travels

1. The check that opens or closes an incident saves one `Delivery` per channel in MongoDB
   (unique per incident, kind and channel, so an alert is never created twice), then queues it.
2. The notification worker sends it. A network error, a timeout, HTTP 429 or a 5xx answer is retried
   six times over about 8 minutes (15 s, 30 s, 1 min, 2 min, 4 min). Any other answer is final.
3. The delivery ends as `sent`, `failed` (with the reason) or `skipped` (for example the email address
   is not verified, or the daily limit is reached). Each outcome except `skipped` is written to the
   incident's timeline.
4. Every minute the worker's sweeper creates alerts a crash left missing and re-queues deliveries
   Redis lost. Redis can lose everything: MongoDB holds the truth.

An alert is delivered at least once. If a worker dies after the provider accepted a message but
before MongoDB recorded it, the retry sends it again. Webhooks carry a delivery id so a receiver can
drop the duplicate.

The "recovered" alert goes only to channels that were told the monitor went down.

## Maintenance windows

A window (`/dashboard/maintenance`, or `/api/maintenance` with an API key) holds back the **down**
alert of the monitors it covers (none listed = all). Checks keep running and the incident opens and
is recorded as usual; the timeline gets an `alert_held` line. The incident stores `openAlertsHeldUntil`;
the sweeper looks again every minute and sends the alert once no window covers the monitor any more
(the window ended, was cancelled, or was shortened) **if the incident is still open**. An outage that
ended inside the window is never alerted, and "recovered" alerts follow the usual rule (only to channels
that heard "down"). Recovery alerts for outages announced before the window, test alerts and certificate
warnings are not held. A window lasts at most 7 days; 20 upcoming or active windows per account.

## Certificate warnings

For `https` monitors, each check reads the certificate's expiry date from the connection (the first
HTTPS address contacted, so a redirect to another host does not hide the monitored host's own
certificate) and stores it on the monitor (`sslExpiresAt`). When 14, 7, 3 and 1 whole days are left a
warning (`ssl_expiring`) goes to the monitor's channels, once per level and certificate: seeing a
certificate for the first time with 2 days left sends one warning (level 3), not three. A renewed
certificate (a new expiry date) starts the count again. `sslWarnings: false` on a monitor turns it off;
`alertsEnabled: false` also silences it. Warnings count against the daily email limit.

Dates are only readable when the API runs on Node (production: `node dist/server.js`). Under Bun
(`bun run dev`) the TLS socket gives no certificate, so no warnings are produced in development.
An expired certificate makes the check itself fail (a down check), so the warning is the only notice in advance.

## Channels

| Type | Address | Notes |
|---|---|---|
| Email | the account's own address | Only after it is verified. One per account. Counted against `MAX_ALERT_EMAILS_PER_USER_PER_DAY` |
| Discord | `https://discord.com/api/webhooks/…` | Messages cannot ping anyone (`allowed_mentions` is empty) |
| Slack | `https://hooks.slack.com/services/…` | |
| Webhook | any `http(s)` URL | Signed. Goes through the same private-address guard as monitors |

Saved addresses are encrypted like header values and never returned by the API. A monitor can turn
alerts off, or list the channels it uses (`alertsEnabled`, `alertChannelIds`); with no list it uses
every enabled channel of the account.

## Emails

Every email uses one layout, a short letter (`services/emailLayout.ts`): inline styles, no images, no web
fonts and no bold text. The colour of the headline shows the status (red down, green recovered, yellow
certificate, teal for the rest), and inboxes that follow the system theme get a dark version. Each one
has a plain-text version with the same content.

Alert emails greet the account by first name and show the monitored request as method, host and path
(never the query string or a login in the address). Verification and reset emails never contain the
name: anyone can sign up with a stranger's address, and the name would let them choose text we send there.

Times in emails, Discord and Slack are written in the account's time zone (`timeZone` on the profile)
with the zone after them, for example `19 Dec 2026, 7:42 PM (GMT+5:30)`; UTC when none is set.
Webhook JSON keeps ISO times in UTC.

## Custom webhook format

`POST` with `Content-Type: application/json` and these headers:

| Header | Value |
|---|---|
| `X-Sentinel-Event` | `incident.opened`, `incident.resolved`, `certificate.expiring` or `test` |
| `X-Sentinel-Delivery` | unique id of this message, the same on every retry |
| `X-Sentinel-Timestamp` | Unix time in seconds when it was signed |
| `X-Sentinel-Signature` | `sha256=` and the hex HMAC-SHA256 of `<timestamp>.<raw body>` with the channel's signing secret |

Body:

```json
{
  "event": "incident.opened",
  "deliveryId": "665f…",
  "monitor": { "id": "665f…", "name": "Orders API" },
  "incident": {
    "id": "665f…", "status": "open", "cause": "HTTP 503",
    "startedAt": "2026-01-01T12:00:00.000Z", "openedAt": "2026-01-01T12:02:00.000Z", "resolvedAt": null
  },
  "certificate": null,
  "url": "https://app.example.com/dashboard/incidents/665f…",
  "sentAt": "2026-01-01T12:02:01.000Z"
}
```

For `certificate.expiring`, `incident` is `null` and `certificate` is
`{ "expiresAt": "2027-01-05T10:00:00.000Z", "daysLeft": 3 }`; `url` points to the monitor.

Verify in Node:

```js
const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
const ok = crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signatureHeader));
// and reject the request if the timestamp is more than 5 minutes old
```

The signing secret is shown once, when the channel is created or its secret is replaced.

## Email accounts

Sign-up sends a verification link (valid 24 hours). "Forgot password" sends a reset link (valid 1 hour,
works once, signs the account out everywhere). Links are one-time tokens stored only as SHA-256.
Both endpoints answer the same whether or not the address has an account.

## Setting up an email provider

Render's free plan blocks SMTP ports, so email goes through an HTTP API. In the provider's dashboard
create an API key and verify a sender address, then set on the server:

| Name | Value |
|---|---|
| `EMAIL_PROVIDER` | `brevo` (300 emails a day free) or `resend` (100 a day, 3,000 a month) |
| `EMAIL_API_KEY` | the key |
| `EMAIL_FROM` | the verified sender address |
| `MAX_ALERT_EMAILS_PER_USER_PER_DAY` | `20` |
| `PING_EMAIL` | optional: an address that gets a short email when a page of yours calls `POST /api/public/ping` (at most 20 a day). Unset turns it off |

Without a provider (`EMAIL_PROVIDER` unset in production) accounts still work; email alerts are
recorded as skipped, and nobody can verify an address or reset a password by email.
