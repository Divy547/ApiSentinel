import { Schema, model } from 'mongoose';

const UserSchema = new Schema(
  {
    // Stored lowercase and trimmed, so the unique index treats Foo@x.com and foo@x.com as one account.
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
    passwordHash: { type: String, required: true },
    // Set when the owner of the address clicked the link in the verification email.
    emailVerifiedAt: { type: Date },
  },
  { timestamps: true }
);

export const UserModel = model('User', UserSchema);
