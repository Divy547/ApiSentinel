import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthTokenModel } from '../src/models/authToken.model.js';
import { DeliveryModel } from '../src/models/delivery.model.js';
import { SessionModel } from '../src/models/session.model.js';
import { UserModel } from '../src/models/user.model.js';
import { processDelivery } from '../src/services/notification.service.js';
import { decryptValue } from '../src/services/secrets.service.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

let app: import('express').Application;
const HIGH = { signupPerHour: 1000, loginPerIp: 1000, loginPerEmail: 1000, forgotPerIp: 1000, forgotPerEmail: 1000, tokenPerIp: 1000, resendPerHour: 1000 };
const fetchMock = vi.fn();
const creds = { name: 'Click evil.example now', email: 'ada@example.com', password: 'correct horse battery' };

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubEnv('CLIENT_ORIGIN', 'https://app.example.com');
  vi.stubEnv('EMAIL_PROVIDER', 'brevo');
  vi.stubEnv('EMAIL_API_KEY', 'k');
  vi.stubEnv('EMAIL_FROM', 'alerts@sentinel.test');
  const { createApp } = await import('../src/app.js');
  app = createApp({ authLimits: HIGH });
  await connectTestDb('emailAuth');
});
afterAll(async () => {
  await disconnectTestDb();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
beforeEach(async () => {
  await clearTestDb();
  fetchMock.mockReset().mockResolvedValue(new Response('{}', { status: 201 }));
  vi.stubGlobal('fetch', fetchMock);
});

async function signUp() {
  const res = await request(app).post('/api/auth/signup').send(creds);
  const sid = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('sid='))!.split(';')[0]!;
  return { res, sid, csrf: res.body.csrfToken as string };
}

/** Sends everything pending, as the notification worker would, and returns the emails that went out. */
async function sendPending() {
  for (const d of await DeliveryModel.find({ status: 'pending' }).sort({ createdAt: 1 })) {
    await processDelivery(String(d._id), { lastAttempt: false });
  }
  return fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));
}

/** The token in the newest email's link. */
const tokenFrom = (email: { textContent: string }) => new URL(email.textContent.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;

describe('email verification', () => {
  it('signs up unverified, emails a link, and verifies with it', async () => {
    const { res, sid, csrf } = await signUp();
    expect(res.body.user.emailVerified).toBe(false);

    const [email] = await sendPending();
    expect(email.to).toEqual([{ email: 'ada@example.com' }]);
    expect(email.subject).toMatch(/Confirm your email/);
    expect(email.textContent).toContain('https://app.example.com/verify-email?token=');
    const token = tokenFrom(email);
    // Anyone can sign up with a stranger's address, so the chosen name must not reach that inbox.
    expect(JSON.stringify(email)).not.toContain('evil');

    const verified = await request(app).post('/api/auth/verify-email').send({ token });
    expect(verified.status).toBe(200);
    expect((await UserModel.findOne({ email: creds.email }))!.emailVerifiedAt).toBeInstanceOf(Date);

    const me = await request(app).get('/api/auth/me').set('Cookie', sid);
    expect(me.body.user.emailVerified).toBe(true);
    void csrf;
  });

  it('works without being logged in, and only once', async () => {
    await signUp();
    const token = tokenFrom((await sendPending())[0]);
    expect((await request(app).post('/api/auth/verify-email').send({ token })).status).toBe(200);
    expect((await request(app).post('/api/auth/verify-email').send({ token })).status).toBe(400);
  });

  it('rejects unknown, expired and wrongly-purposed tokens', async () => {
    await signUp();
    const token = tokenFrom((await sendPending())[0]);
    expect((await request(app).post('/api/auth/verify-email').send({ token: 'nope' })).status).toBe(400);
    expect((await request(app).post('/api/auth/verify-email').send({})).status).toBe(400);
    expect((await request(app).post('/api/auth/reset-password').send({ token, password: 'a brand new password' })).status).toBe(400);

    await AuthTokenModel.updateMany({}, { expiresAt: new Date(Date.now() - 1000) });
    expect((await request(app).post('/api/auth/verify-email').send({ token })).status).toBe(400);
  });

  it('stores the link token hashed, and removes it from the delivery once sent', async () => {
    await signUp();
    const [delivery] = await DeliveryModel.find({});
    const token = decryptValue(delivery!.payload!, `delivery:${delivery!._id}`);
    expect(await AuthTokenModel.countDocuments({ tokenHash: token })).toBe(0);
    expect(await AuthTokenModel.countDocuments({})).toBe(1);

    await sendPending();
    expect((await DeliveryModel.findById(delivery!._id))!.payload).toBeUndefined();
  });

  it('still lets someone sign up when the email provider is down', async () => {
    fetchMock.mockResolvedValue(new Response('down', { status: 503 }));
    const { res } = await signUp();
    expect(res.status).toBe(201);
    await expect(processDelivery(String((await DeliveryModel.findOne({}))!._id), { lastAttempt: false })).rejects.toThrow(/503/);
  });

  it('can be sent again, but not more than once a minute', async () => {
    const { sid, csrf } = await signUp();
    const resend = () => request(app).post('/api/auth/resend-verification').set('Cookie', sid).set('X-CSRF-Token', csrf);

    expect((await resend()).status).toBe(429); // the sign-up email was a moment ago
    await DeliveryModel.updateMany({}, { createdAt: new Date(Date.now() - 2 * 60_000) });
    expect((await resend()).status).toBe(200);
    expect(await DeliveryModel.countDocuments({ kind: 'verify_email' })).toBe(2);

    // The older link stops working when a new one is made.
    const [first, second] = (await sendPending()).map(tokenFrom);
    expect((await request(app).post('/api/auth/verify-email').send({ token: first })).status).toBe(400);
    expect((await request(app).post('/api/auth/verify-email').send({ token: second })).status).toBe(200);
  });

  it('needs a login to ask for another email, and says nothing is needed once verified', async () => {
    expect((await request(app).post('/api/auth/resend-verification')).status).toBe(401);
    const { sid, csrf } = await signUp();
    await UserModel.updateOne({ email: creds.email }, { emailVerifiedAt: new Date() });
    const res = await request(app).post('/api/auth/resend-verification').set('Cookie', sid).set('X-CSRF-Token', csrf);
    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/already verified/);
  });
});

describe('password reset', () => {
  it('emails a link that sets a new password, ends every session, and verifies the address', async () => {
    const { sid } = await signUp();
    fetchMock.mockClear();
    await DeliveryModel.deleteMany({});

    const asked = await request(app).post('/api/auth/forgot-password').send({ email: 'ADA@example.com' });
    expect(asked.status).toBe(200);
    const [email] = await sendPending();
    expect(email.subject).toMatch(/Reset your API Sentinel password/);
    expect(email.textContent).toContain('https://app.example.com/reset-password?token=');
    expect(JSON.stringify(email)).not.toContain('evil');

    const reset = await request(app).post('/api/auth/reset-password').send({ token: tokenFrom(email), password: 'a brand new password' });
    expect(reset.status).toBe(200);

    // The old session is gone, the old password stops working, the new one works.
    expect((await request(app).get('/api/auth/me').set('Cookie', sid)).status).toBe(401);
    expect(await SessionModel.countDocuments({})).toBe(0);
    expect((await request(app).post('/api/auth/login').send(creds)).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ email: creds.email, password: 'a brand new password' })).status).toBe(200);
    expect((await UserModel.findOne({ email: creds.email }))!.emailVerifiedAt).toBeInstanceOf(Date);
  });

  it('answers the same for an address with no account, and sends nothing', async () => {
    await signUp();
    const known = await request(app).post('/api/auth/forgot-password').send({ email: creds.email });
    const unknown = await request(app).post('/api/auth/forgot-password').send({ email: 'nobody@example.com' });
    expect(unknown.status).toBe(known.status);
    expect(unknown.body).toEqual(known.body);
    expect(await DeliveryModel.countDocuments({ kind: 'password_reset' })).toBe(1);
    expect((await request(app).post('/api/auth/forgot-password').send({ email: 'not an email' })).status).toBe(400);
  });

  it('does not send a second reset email within a minute', async () => {
    await signUp();
    await request(app).post('/api/auth/forgot-password').send({ email: creds.email });
    await request(app).post('/api/auth/forgot-password').send({ email: creds.email });
    expect(await DeliveryModel.countDocuments({ kind: 'password_reset' })).toBe(1);
  });

  it('works once only, and only until it expires', async () => {
    await signUp();
    await request(app).post('/api/auth/forgot-password').send({ email: creds.email });
    const token = tokenFrom((await sendPending()).at(-1));
    const use = (password = 'a brand new password') => request(app).post('/api/auth/reset-password').send({ token, password });

    expect((await use()).status).toBe(200);
    expect((await use('yet another password')).status).toBe(400);

    await request(app).post('/api/auth/forgot-password').send({ email: creds.email });
    await DeliveryModel.updateMany({}, { createdAt: new Date(Date.now() - 2 * 60_000) });
    await AuthTokenModel.updateMany({}, { expiresAt: new Date(Date.now() - 1000) });
    expect((await use()).status).toBe(400);
  });

  it('does not use up the link when the new password is too short', async () => {
    await signUp();
    await request(app).post('/api/auth/forgot-password').send({ email: creds.email });
    const token = tokenFrom((await sendPending()).at(-1));
    expect((await request(app).post('/api/auth/reset-password').send({ token, password: 'short' })).status).toBe(400);
    expect((await request(app).post('/api/auth/reset-password').send({ token, password: 'long enough password' })).status).toBe(200);
  });

  it('is rate limited per address', async () => {
    const { createApp } = await import('../src/app.js');
    const limited = createApp({ authLimits: { ...HIGH, forgotPerEmail: 2 } });
    const ask = () => request(limited).post('/api/auth/forgot-password').send({ email: 'victim@example.com' });
    expect((await ask()).status).toBe(200);
    expect((await ask()).status).toBe(200);
    expect((await ask()).status).toBe(429);
  });

  it('limits attempts to use a token', async () => {
    const { createApp } = await import('../src/app.js');
    const limited = createApp({ authLimits: { ...HIGH, tokenPerIp: 2 } });
    const guess = () => request(limited).post('/api/auth/verify-email').send({ token: 'guess' });
    expect((await guess()).status).toBe(400);
    expect((await guess()).status).toBe(400);
    expect((await guess()).status).toBe(429);
  });
});
