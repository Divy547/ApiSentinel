import type { Request, Response } from "express";
import { SettingsModel } from "../models/settings.models.js";

// Created on first read; the upsert is atomic, so two requests cannot create two documents.
async function getForUser(userId: string) {
  return SettingsModel.findOneAndUpdate(
    { userId },
    { $setOnInsert: { userId } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

export async function getSettings(req: Request, res: Response) {
  res.json(await getForUser(req.auth!.userId));
}

export async function updateSettings(req: Request, res: Response) {
  const doc = await getForUser(req.auth!.userId);

  const { slowThresholdMs, uiRefreshSec } = req.body ?? {};

  if (slowThresholdMs != null) doc.slowThresholdMs = Number(slowThresholdMs);
  if (uiRefreshSec != null) doc.uiRefreshSec = Number(uiRefreshSec);

  await doc.save();
  res.json(doc);
}
