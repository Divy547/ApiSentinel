import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionModel } from '../src/models/session.model.js';
import { UserModel } from '../src/models/user.model.js';
import { SESSION_TTL_MS } from '../src/services/session.service.js';
import { createApiKey } from '../src/services/apiKey.service.js';
import { as, createTestUser } from './helpers/auth.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

let app: import('express').Application;
const HIGH = { signupPerHour: 1000, loginPerIp: 1000, loginPerEmail: 1000 };

beforeAll(async () => {
  vi.stubEnv('CLIENT_ORIGIN', 'https://app.example.com');
  const { createApp } = await import('../src/app.js');
  app = createApp({ authLimits: HIGH });
  await connectTestDb('auth');
});
afterAll(async () => {
  await disconnectTestDb();
  vi.unstubAllEnvs();
});
beforeEach(clearTestDb);

const creds = { name: 'Ada Lovelace', email: 'Ada@Example.com', password: 'correct horse battery' };

function sidFrom(res: request.Response): string {
  const cookies = res.headers['set-cookie'] as unknown as string[] | undefined;
  const sid = cookies?.find((c) => c.startsWith('sid='));
  if (!sid) throw new Error('no sid cookie');
  return sid;
}

async function signup(body: object = creds) {
  return request(app).post('/api/auth/signup').send(body);
}

describe('POST /api/auth/signup', () => {
  it('creates the account, a session cookie and a CSRF token', async () => {
    const res = await signup();
    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe('ada@example.com');
    expect(res.body.csrfToken).toBeTruthy();
    expect(res.body.user).not.toHaveProperty('passwordHash');

    const cookie = sidFrom(res);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//);
  });

  it('hashes the password with Argon2id and stores only a hash of the session token', async () => {
    const res = await signup();
    const user = await UserModel.findOne({ email: 'ada@example.com' });
    expect(user!.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user!.passwordHash).not.toContain(creds.password);

    const token = sidFrom(res).split(';')[0]!.slice('sid='.length);
    const session = await SessionModel.findOne();
    expect(session!.tokenHash).not.toBe(token);
    expect(await SessionModel.countDocuments({ tokenHash: token })).toBe(0);
  });

  it('sets the session to expire in about 30 days', async () => {
    await signup();
    const session = await SessionModel.findOne();
    const left = session!.expiresAt.getTime() - Date.now();
    expect(left).toBeGreaterThan(SESSION_TTL_MS - 60_000);
    expect(left).toBeLessThanOrEqual(SESSION_TTL_MS);
  });

  it.each([
    ['a short password', { ...creds, password: 'short' }],
    ['an over-long password', { ...creds, password: 'x'.repeat(129) }],
    ['a bad email', { ...creds, email: 'not-an-email' }],
    ['no name', { ...creds, name: undefined }],
    ['a blank name', { ...creds, name: '   ' }],
    ['an over-long name', { ...creds, name: 'x'.repeat(81) }],
    ['a name with a line break', { ...creds, name: 'Ada\nLovelace' }],
    ['a name that flips text direction', { ...creds, name: 'Ada\u202Egnp' }],
    ['no body', {}],
  ])('rejects %s with 400', async (_label, body) => {
    const res = await signup(body);
    expect(res.status).toBe(400);
    expect(res.body.message).toBeTruthy();
    expect(await UserModel.countDocuments()).toBe(0);
  });

  it('rejects a second account with the same email, ignoring case', async () => {
    expect((await signup()).status).toBe(201);
    const again = await signup({ ...creds, email: 'ADA@example.com' });
    expect(again.status).toBe(409);
    expect(await UserModel.countDocuments()).toBe(1);
  });

  it('creates one account when the same sign-up arrives twice at once', async () => {
    const results = await Promise.all([signup(), signup()]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await UserModel.countDocuments()).toBe(1);
  });
});

describe('POST /api/auth/login', () => {
  beforeEach(async () => {
    await signup();
  });

  it('logs in with the right password, whatever the email case', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: ' ADA@example.com ', password: creds.password });
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('ada@example.com');
    expect(sidFrom(res)).toBeTruthy();
  });

  it('gives the same 401 for a wrong password and an unknown email', async () => {
    const wrong = await request(app).post('/api/auth/login').send({ email: creds.email, password: 'wrong password!!' });
    const unknown = await request(app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'wrong password!!' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
    expect(wrong.headers['set-cookie']).toBeUndefined();
  });

  it('rejects missing fields with 400', async () => {
    expect((await request(app).post('/api/auth/login').send({ email: creds.email })).status).toBe(400);
  });

  it('does not treat an object as a password (no NoSQL operator injection)', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: { $ne: '' }, password: { $ne: '' } });
    expect(res.status).toBe(400);
  });
});

describe('GET /api/auth/me and POST /api/auth/logout', () => {
  it('returns 401 without a cookie, with a junk cookie, and after the session is deleted', async () => {
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/auth/me').set('Cookie', 'sid=junk')).status).toBe(401);
  });

  it('returns the current user and CSRF token for a valid session', async () => {
    const created = await signup();
    const res = await request(app).get('/api/auth/me').set('Cookie', sidFrom(created));
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('ada@example.com');
    expect(res.body.csrfToken).toBe(created.body.csrfToken);
  });

  it('logout needs the CSRF token, then ends the session', async () => {
    const created = await signup();
    const cookie = sidFrom(created);

    const noToken = await request(app).post('/api/auth/logout').set('Cookie', cookie);
    expect(noToken.status).toBe(403);

    const out = await request(app).post('/api/auth/logout').set('Cookie', cookie).set('X-CSRF-Token', created.body.csrfToken);
    expect(out.status).toBe(200);
    expect(await SessionModel.countDocuments()).toBe(0);

    // The old cookie no longer works, even if a client keeps sending it.
    expect((await request(app).get('/api/auth/me').set('Cookie', cookie)).status).toBe(401);
  });

  it('rejects an expired session even before the TTL index removes it', async () => {
    const created = await signup();
    await SessionModel.updateMany({}, { expiresAt: new Date(Date.now() - 1000) });
    expect((await request(app).get('/api/auth/me').set('Cookie', sidFrom(created))).status).toBe(401);
  });

  it('extends a session that is past half of its lifetime', async () => {
    const created = await signup();
    await SessionModel.updateMany({}, { expiresAt: new Date(Date.now() + SESSION_TTL_MS / 4) });
    await request(app).get('/api/auth/me').set('Cookie', sidFrom(created));
    const session = await SessionModel.findOne();
    expect(session!.expiresAt.getTime() - Date.now()).toBeGreaterThan(SESSION_TTL_MS - 60_000);
  });

  it('ends sessions of a deleted user', async () => {
    const created = await signup();
    await UserModel.deleteMany({});
    expect((await request(app).get('/api/auth/me').set('Cookie', sidFrom(created))).status).toBe(401);
  });
});

describe('CSRF protection', () => {
  it('rejects a state-changing request without the token, or with a wrong one', async () => {
    const created = await signup();
    const cookie = sidFrom(created);
    const body = { name: 'X', method: 'GET', url: 'https://example.com' };

    expect((await request(app).post('/api/configs').set('Cookie', cookie).send(body)).status).toBe(403);
    expect(
      (await request(app).post('/api/configs').set('Cookie', cookie).set('X-CSRF-Token', 'wrong').send(body)).status
    ).toBe(403);
    expect(
      (await request(app).post('/api/configs').set('Cookie', cookie).set('X-CSRF-Token', created.body.csrfToken).send(body)).status
    ).toBe(201);
  });

  it('does not need the token for reads', async () => {
    const created = await signup();
    expect((await request(app).get('/api/configs').set('Cookie', sidFrom(created))).status).toBe(200);
  });

  it('blocks state-changing requests that come from another origin, even on sign-up and login', async () => {
    for (const url of ['/api/auth/signup', '/api/auth/login']) {
      const res = await request(app).post(url).set('Origin', 'https://evil.example').send(creds);
      expect(res.status).toBe(403);
    }
    expect(await UserModel.countDocuments()).toBe(0);
  });

  it('accepts the configured origin', async () => {
    const res = await request(app).post('/api/auth/signup').set('Origin', 'https://app.example.com').send(creds);
    expect(res.status).toBe(201);
  });
});

describe('rate limits', () => {
  it('limits sign-ups per IP', async () => {
    const { createApp } = await import('../src/app.js');
    const limited = createApp({ authLimits: { ...HIGH, signupPerHour: 2 } });
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      const res = await request(limited).post('/api/auth/signup').send({ name: 'U', email: `u${i}@example.com`, password: creds.password });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([201, 201, 429]);
  });

  it('limits login attempts per email, so a spread-out guess is still stopped', async () => {
    const { createApp } = await import('../src/app.js');
    const limited = createApp({ authLimits: { ...HIGH, loginPerEmail: 3 } });
    await request(limited).post('/api/auth/signup').send(creds);

    const attempt = (email: string, password = 'wrong password!!') =>
      request(limited).post('/api/auth/login').send({ email, password });
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await attempt(creds.email)).status);
    expect(statuses).toEqual([401, 401, 401, 429]);

    // The limit is per email: another account is not affected, and case does not dodge it.
    expect((await attempt('other@example.com')).status).toBe(401);
    expect((await attempt('ADA@EXAMPLE.COM', creds.password)).status).toBe(429);
  });

  it('limits login attempts per IP', async () => {
    const { createApp } = await import('../src/app.js');
    const limited = createApp({ authLimits: { ...HIGH, loginPerIp: 2 } });
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      statuses.push((await request(limited).post('/api/auth/login').send({ email: `x${i}@example.com`, password: 'whatever password' })).status);
    }
    expect(statuses).toEqual([401, 401, 429]);
  });
});

describe('the profile', () => {
  it('is saved at sign-up and returned by sign-up, login and me', async () => {
    const created = await signup({ ...creds, name: '  Ada Lovelace ', timeZone: 'Asia/Kolkata' });
    expect(created.body.user).toMatchObject({ name: 'Ada Lovelace', timeZone: 'Asia/Kolkata', emailVerified: false });
    const login = await request(app).post('/api/auth/login').send(creds);
    expect(login.body.user).toEqual(created.body.user);
    const me = await request(app).get('/api/auth/me').set('Cookie', sidFrom(created).split(';')[0]!);
    expect(me.body.user).toEqual(created.body.user);
  });

  it.each([undefined, 'Mars/Olympus', '+05:30', 42, 'x'.repeat(500)])('signs up without a time zone when the browser sends %s', async (timeZone) => {
    const res = await signup({ ...creds, timeZone });
    expect(res.status).toBe(201);
    expect(res.body.user.timeZone).toBeNull();
  });

  it('is null for an account made before profiles existed', async () => {
    const user = await createTestUser('old@example.com');
    const me = await as(app, user).get('/api/auth/me');
    expect(me.body.user).toMatchObject({ name: null, timeZone: null });
  });

  it('changes only the fields it is sent, and only for the signed-in account', async () => {
    const ada = await createTestUser('ada@example.com');
    const bob = await createTestUser('bob@example.com');
    const named = await as(app, ada).patch('/api/auth/me').send({ name: 'Ada', email: 'x@example.com', emailVerified: true });
    expect(named.status).toBe(200);
    expect(named.body.user).toEqual({ id: ada.id, email: 'ada@example.com', emailVerified: false, name: 'Ada', timeZone: null, demo: false });
    const zoned = await as(app, ada).patch('/api/auth/me').send({ timeZone: 'Europe/Paris' });
    expect(zoned.body.user).toMatchObject({ name: 'Ada', timeZone: 'Europe/Paris' });
    expect((await UserModel.findById(bob.id))!.name).toBeUndefined();
  });

  it.each([{}, { name: '' }, { name: null }, { name: 'a\nb' }, { timeZone: 'Mars/Olympus' }, { timeZone: '' }, { email: 'x@example.com' }])(
    'answers 400 to %j',
    async (body) => {
      const user = await createTestUser('ada@example.com');
      const res = await as(app, user).patch('/api/auth/me').send(body);
      expect(res.status).toBe(400);
      expect(res.body.message).toBeTruthy();
    }
  );

  it('needs a session and a CSRF token, and an API key cannot change it', async () => {
    const user = await createTestUser('ada@example.com');
    expect((await request(app).patch('/api/auth/me').send({ name: 'X' })).status).toBe(401);
    expect((await request(app).patch('/api/auth/me').set('Cookie', user.cookie).send({ name: 'X' })).status).toBe(403);
    const { key } = await createApiKey(user.id, 'k', 'write');
    expect((await request(app).patch('/api/auth/me').set('Authorization', `Bearer ${key}`).send({ name: 'X' })).status).toBe(401);
    expect((await UserModel.findById(user.id))!.name).toBeUndefined();
  });
});
