import type { Request, Response } from "express";
import { ApiConfigModel } from "../models/apiConfig.models.js";
import { ApiMonitorLogModel } from "../models/apiMonitorLog.model.js";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 1000;

export async function getMonitorLogs(req: Request, res: Response) {
  const { apiConfigId, limit } = req.query;

  if (!apiConfigId || typeof apiConfigId !== "string") {
    return res.status(400).json({ message: "apiConfigId is required" });
  }

  // Logs carry no owner of their own: they belong to whoever owns the monitor.
  const owned = await ApiConfigModel.exists({ _id: apiConfigId, userId: req.auth!.userId });
  if (!owned) return res.status(404).json({ message: "Config not found" });

  const parsedLimit = Math.trunc(Number(limit));
  const safeLimit = parsedLimit > 0 ? Math.min(parsedLimit, MAX_LIMIT) : DEFAULT_LIMIT;

  const logs = await ApiMonitorLogModel.find({ apiConfigId })
    .sort({ checkedAt: -1 })
    .limit(safeLimit);

  res.json(logs);
}
