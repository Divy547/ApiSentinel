import type { Application } from 'express';
import request from 'supertest';
import { SessionModel } from '../../src/models/session.model.js';
import { UserModel } from '../../src/models/user.model.js';
import { createSession } from '../../src/services/session.service.js';

export interface TestUser {
  id: string;
  email: string;
  cookie: string;
  csrf: string;
}

/** Creates an account and a live session directly in the database, skipping the login endpoints. */
export async function createTestUser(email: string): Promise<TestUser> {
  const user = await UserModel.create({ email, passwordHash: 'not-a-real-hash' });
  const { token, csrfToken } = await createSession(user.id);
  return { id: user.id, email, cookie: `sid=${token}`, csrf: csrfToken };
}

export async function clearAuthCollections() {
  await Promise.all([UserModel.deleteMany({}), SessionModel.deleteMany({})]);
}

/** A supertest wrapper that sends the user's cookie, and the CSRF header on state-changing methods. */
export function as(app: Application, user: TestUser) {
  const withAuth = (t: request.Test, unsafe: boolean) => {
    t.set('Cookie', user.cookie);
    if (unsafe) t.set('X-CSRF-Token', user.csrf);
    return t;
  };
  return {
    get: (url: string) => withAuth(request(app).get(url), false),
    post: (url: string) => withAuth(request(app).post(url), true),
    put: (url: string) => withAuth(request(app).put(url), true),
    patch: (url: string) => withAuth(request(app).patch(url), true),
    delete: (url: string) => withAuth(request(app).delete(url), true),
  };
}
