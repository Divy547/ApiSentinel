import { ApiMonitorLogModel } from "../models/apiMonitorLog.model.js";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 1000;

export async function getMonitorLogs(req: any, res: any) {
  const { apiConfigId, limit } = req.query;

  if (!apiConfigId) {
    return res.status(400).json({ message: "apiConfigId is required" });
  }

  const parsedLimit = Math.trunc(Number(limit));
  const safeLimit = parsedLimit > 0 ? Math.min(parsedLimit, MAX_LIMIT) : DEFAULT_LIMIT;

  const logs = await ApiMonitorLogModel.find({ apiConfigId })
    .sort({ checkedAt: -1 })
    .limit(safeLimit);

  res.json(logs);
}
