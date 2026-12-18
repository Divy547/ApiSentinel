import type { Request, Response } from "express";
import { Types } from "mongoose";
import { ApiConfigModel } from "../models/apiConfig.models.js";
import { ApiMonitorLogModel } from "../models/apiMonitorLog.model.js";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const MAX_SEARCH_LENGTH = 100;

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

interface Cursor {
  t: number;
  id: string;
}

/** The position after the last log of a page, as an opaque string for the next request. */
const encodeCursor = (log: { checkedAt: Date; _id: unknown }): string =>
  Buffer.from(JSON.stringify({ t: log.checkedAt.getTime(), id: String(log._id) })).toString("base64url");

function decodeCursor(raw: string): Cursor | null {
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (Number.isFinite(parsed?.t) && typeof parsed?.id === "string" && Types.ObjectId.isValid(parsed.id)) return parsed;
  } catch {
    /* falls through */
  }
  return null;
}

const asString = (value: unknown) => (typeof value === "string" ? value : undefined);

function parseDate(value: unknown): Date | null | undefined {
  if (value === undefined || value === "") return undefined;
  const date = typeof value === "string" ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

/**
 * GET /api/monitor/logs?apiConfigId=&limit=50&before=&status=up|down&from=&to=&minResponseMs=&maxResponseMs=&q=
 * Newest first. Filters are applied by the database, and `before` (the `nextCursor` of the
 * previous page) continues where it stopped. Answers { logs, nextCursor, total }: `total` counts
 * everything the filters match, not just this page.
 */
export async function getMonitorLogs(req: Request, res: Response) {
  const { apiConfigId, limit, before, status, q } = req.query;

  if (!apiConfigId || typeof apiConfigId !== "string") {
    return res.status(400).json({ message: "apiConfigId is required" });
  }

  // Logs carry no owner of their own: they belong to whoever owns the monitor.
  const owned = await ApiConfigModel.exists({ _id: apiConfigId, userId: req.auth!.userId });
  if (!owned) return res.status(404).json({ message: "Config not found" });

  const filter: Record<string, unknown> = { apiConfigId: new Types.ObjectId(apiConfigId) };

  if (status !== undefined) {
    if (status !== "up" && status !== "down") return res.status(400).json({ message: "status must be up or down" });
    filter.isUp = status === "up";
  }

  const from = parseDate(req.query.from);
  const to = parseDate(req.query.to);
  if (from === null || to === null) return res.status(400).json({ message: "from and to must be dates" });
  if (from || to) filter.checkedAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };

  // Slower than minResponseMs, and/or no slower than maxResponseMs: together they tell "slow" from "healthy".
  const timeBounds: Record<string, number> = {};
  for (const [name, op] of [["minResponseMs", "$gt"], ["maxResponseMs", "$lte"]] as const) {
    const raw = req.query[name];
    if (raw === undefined) continue;
    const value = Number(raw);
    if (raw === "" || !Number.isFinite(value) || value < 0) return res.status(400).json({ message: `${name} must be a number` });
    timeBounds[op] = value;
  }
  if (Object.keys(timeBounds).length > 0) filter.responseTime = timeBounds;

  const search = asString(q)?.trim();
  if (q !== undefined && (typeof q !== "string" || search!.length > MAX_SEARCH_LENGTH)) {
    return res.status(400).json({ message: `q must be text of at most ${MAX_SEARCH_LENGTH} characters` });
  }
  if (search) filter.error = { $regex: escapeRegex(search), $options: "i" };

  // The total ignores the cursor: it is the size of the whole filtered list.
  const page: Record<string, unknown> = { ...filter };
  if (before !== undefined) {
    const cursor = typeof before === "string" ? decodeCursor(before) : null;
    if (!cursor) return res.status(400).json({ message: "before is not a valid cursor" });
    const at = new Date(cursor.t);
    // Strictly after the last log shown, in the same (checkedAt, _id) order the list is sorted by
    page.$or = [{ checkedAt: { $lt: at } }, { checkedAt: at, _id: { $lt: new Types.ObjectId(cursor.id) } }];
  }
  const parsedLimit = Math.trunc(Number(limit));
  const safeLimit = parsedLimit > 0 ? Math.min(parsedLimit, MAX_LIMIT) : DEFAULT_LIMIT;

  const [rows, total] = await Promise.all([
    ApiMonitorLogModel.find(page)
      .sort({ checkedAt: -1, _id: -1 })
      .limit(safeLimit + 1) // one more than asked tells whether there is a next page
      .lean(),
    ApiMonitorLogModel.countDocuments(filter),
  ]);

  const logs = rows.slice(0, safeLimit);
  res.json({ logs, nextCursor: rows.length > safeLimit ? encodeCursor(logs[logs.length - 1]!) : null, total });
}
