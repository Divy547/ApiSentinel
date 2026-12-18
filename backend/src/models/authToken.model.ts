import { Schema, model } from 'mongoose';

export const AUTH_TOKEN_PURPOSES = ['verify_email', 'reset_password'] as const;
export type AuthTokenPurpose = (typeof AUTH_TOKEN_PURPOSES)[number];

// One-time tokens sent by email. Only the SHA-256 is stored, like sessions.
const AuthTokenSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  purpose: { type: String, enum: AUTH_TOKEN_PURPOSES, required: true },
  tokenHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true },
});

AuthTokenSchema.index({ userId: 1, purpose: 1 });
AuthTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AuthTokenModel = model('AuthToken', AuthTokenSchema);
