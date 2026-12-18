import { Schema, model } from 'mongoose';

const UserSchema = new Schema(
  {
    // Stored lowercase and trimmed, so the unique index treats Foo@x.com and foo@x.com as one account.
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
    passwordHash: { type: String, required: true },
    // Both optional: accounts made before profiles existed have neither. New accounts always have a name.
    name: { type: String, trim: true, maxlength: 80 },
    // An IANA name such as Asia/Kolkata. Alerts and the app write times in it.
    timeZone: { type: String, maxlength: 64 },
    // Set when the owner of the address clicked the link in the verification email.
    emailVerifiedAt: { type: Date },
  },
  { timestamps: true }
);

export const UserModel = model('User', UserSchema);
