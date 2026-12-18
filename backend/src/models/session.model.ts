import { Schema, model } from 'mongoose';

const SessionSchema = new Schema({
  // SHA-256 of the cookie value. A leaked database cannot be used to log in.
  tokenHash: { type: String, required: true, unique: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  // Sent back by the client in the X-CSRF-Token header on every state-changing request.
  csrfToken: { type: String, required: true },
  createdAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true },
});

// MongoDB removes the document once expiresAt has passed.
SessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const SessionModel = model('Session', SessionSchema);
