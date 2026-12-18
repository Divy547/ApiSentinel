import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { API_KEY_SCOPES, ApiKeyModel } from '../models/apiKey.model.js';
import type { ApiKeyScope } from '../models/apiKey.model.js';
import { createApiKey, MAX_API_KEYS_PER_USER } from '../services/apiKey.service.js';

function serialize(doc: InstanceType<typeof ApiKeyModel>) {
  return {
    id: doc.id,
    name: doc.name,
    scope: doc.scope,
    prefix: doc.prefix,
    lastUsedAt: doc.lastUsedAt ?? null,
    createdAt: (doc as unknown as { createdAt: Date }).createdAt,
  };
}

/** GET /api/keys: the account's keys, never their values. */
export async function listApiKeys(req: Request, res: Response) {
  const keys = await ApiKeyModel.find({ userId: req.auth!.userId }).sort({ createdAt: -1 });
  res.json(keys.map(serialize));
}

/** POST /api/keys: creates a key and returns its value, once. */
export async function createKey(req: Request, res: Response) {
  const userId = req.auth!.userId;
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (name.length < 1 || name.length > 60) {
    return res.status(400).json({ message: 'The name must be 1-60 characters' });
  }
  const scope = req.body?.scope;
  if (!API_KEY_SCOPES.includes(scope)) {
    return res.status(400).json({ message: `scope must be one of: ${API_KEY_SCOPES.join(', ')}` });
  }
  if ((await ApiKeyModel.countDocuments({ userId })) >= MAX_API_KEYS_PER_USER) {
    return res.status(403).json({ message: `You can have at most ${MAX_API_KEYS_PER_USER} API keys` });
  }
  const { doc, key } = await createApiKey(userId, name, scope as ApiKeyScope);
  res.status(201).json({ ...serialize(doc), key });
}

/** DELETE /api/keys/:id: revokes a key. It stops working at once. */
export async function revokeKey(req: Request, res: Response) {
  const id = String(req.params.id);
  const deleted = Types.ObjectId.isValid(id)
    ? await ApiKeyModel.findOneAndDelete({ _id: id, userId: req.auth!.userId })
    : null;
  if (!deleted) return res.status(404).json({ message: 'API key not found' });
  res.json({ message: 'Revoked', id });
}
