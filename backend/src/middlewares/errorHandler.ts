import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { reportError } from "../utils/errorTracking.js";

// Express 5 forwards rejected async handlers here.
export function errorHandler(err: any, req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);

  if (err instanceof mongoose.Error.ValidationError || err instanceof mongoose.Error.CastError) {
    return res.status(400).json({ message: err.message });
  }
  // Errors raised by Express itself, such as malformed JSON or an oversized body
  if (err?.expose && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ message: err.message });
  }

  reportError("Request failed", err, { requestId: res.locals.requestId, method: req.method, route: req.baseUrl + (req.route?.path ?? "") });
  return res.status(500).json({ message: "Internal server error" });
}
