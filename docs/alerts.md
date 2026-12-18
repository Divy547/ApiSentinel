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

## Custom webhook format

`POST` with `Content-Type: application/json` and these headers:

| Header | Value |
|---|---|
| `X-Sentinel-Event` | `incident.opened`, `incident.resolved` or `test` |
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
  "url": "https://app.example.com/dashboard/incidents/665f…",
  "sentAt": "2026-01-01T12:02:01.000Z"
}
```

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

Without a provider (`EMAIL_PROVIDER` unset in production) accounts still work; email alerts are
recorded as skipped, and nobody can verify an address or reset a password by email.
