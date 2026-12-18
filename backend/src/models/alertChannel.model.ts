import { Schema, model } from 'mongoose';

export const CHANNEL_TYPES = ['email', 'discord', 'slack', 'webhook'] as const;
export type ChannelType = (typeof CHANNEL_TYPES)[number];

const AlertChannelSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: CHANNEL_TYPES, required: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    enabled: { type: Boolean, default: true },
    // Discord, Slack and webhook only. The address, encrypted: webhook URLs contain a token.
    target: { type: String },
    // Webhook only. The HMAC signing secret, encrypted.
    signingSecret: { type: String },
    // What the API shows instead of the address, for example "discord.com/…".
    hint: { type: String },
  },
  { timestamps: true }
);

// The email channel always goes to the account's own address, so there is never more than one.
AlertChannelSchema.index(
  { userId: 1, type: 1 },
  { unique: true, partialFilterExpression: { type: 'email' } }
);

export const AlertChannelModel = model('AlertChannel', AlertChannelSchema);
