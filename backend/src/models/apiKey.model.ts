import { Schema, model } from 'mongoose';

export const API_KEY_SCOPES = ['read', 'write'] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

// A key lets a script act as its owner on a few routes (see app.ts). Only the SHA-256 of the key is
// stored, so a leaked database cannot be used to call the API; the key itself is shown once, at creation.
const ApiKeySchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    // read = GET requests only; write = every method on the routes keys may use.
    scope: { type: String, enum: API_KEY_SCOPES, required: true },
    keyHash: { type: String, required: true, unique: true },
    // The first characters of the key, so the owner can tell keys apart in the list.
    prefix: { type: String, required: true },
    lastUsedAt: { type: Date },
  },
  { timestamps: true }
);

export const ApiKeyModel = model('ApiKey', ApiKeySchema);
