import { ApiConfigModel } from "../models/apiConfig.models.js";
import { reportError } from "../utils/errorTracking.js";
import { log } from "../utils/logger.js";
import { ApiMonitorLogModel } from "../models/apiMonitorLog.model.js";
import { executeApiTest } from "./apiExecuter.js";
import { decryptHeaders } from "./configSecrets.js";
import { evaluateRules } from "./checkRules.js";
import { evaluateIncident } from "./incident.service.js";
import { dispatchIncidentAlerts } from "./notification.service.js";
import { handleCertificate } from "./certificate.service.js";
import { publishLiveEvent } from "./liveEvents.service.js";
import type { Rules, RuleFailure } from "./checkRules.js";

export { isUpStatus } from "./checkRules.js";

export type CheckOutcome =
  | { status: "skipped"; reason: "missing" | "paused" }
  | { status: "duplicate" }
  | { status: "recorded"; isUp: boolean; statusCode: number | null; responseTime: number };

/**
 * Checks one monitor once and stores one log. `slot` is the scheduled time of this check:
 * a second check for the same slot (a retry, or another worker) is dropped by the unique index.
 * After each check it opens or closes the monitor's incident (see incident.service.ts).
 * Throws only for unexpected failures such as a database error, so the job can be retried.
 */
export async function checkMonitor(configId: string, slot?: Date): Promise<CheckOutcome> {
  const config = await ApiConfigModel.findById(configId);
  if (!config) return { status: "skipped", reason: "missing" };
  if (config.paused) return { status: "skipped", reason: "paused" };

  const startedAt = Date.now();
  let statusCode: number | null;
  let responseTime: number;
  let error: string | null;
  let rawBody = "";
  let bodyTruncated = false;
  let certExpiresAt: Date | null = null;
  try {
    const result = await executeApiTest({
      method: config.method,
      url: config.url,
      headers: decryptHeaders(config.headers, String(config._id)),
      queryParams: Object.fromEntries(config.queryParams || []),
      body: config.body,
      timeOutMs: config.timeOutMs,
    });
    statusCode = result.statusCode;
    responseTime = result.responseTime; // executor timing
    error = result.error?.message || null;
    rawBody = result.rawBody;
    bodyTruncated = result.bodyTruncated;
    certExpiresAt = result.certExpiresAt ?? null;
  } catch (err: any) {
    statusCode = null;
    responseTime = Date.now() - startedAt;
    error = err?.message || "Unknown error";
  }

  // No answer at all is down, and the error says why. Rules only apply to an answer.
  let isUp = false;
  let failures: RuleFailure[] = [];
  if (statusCode !== null) {
    const evaluation = evaluateRules(
      { statusCode, responseTime, rawBody, bodyTruncated },
      config.rules as Rules | undefined
    );
    isUp = evaluation.passed;
    failures = evaluation.failures;
    error = error ?? failures[0]?.message ?? null;
  }
  const checkedAt = new Date();
  try {
    await ApiMonitorLogModel.create({
      apiConfigId: config._id,
      isUp,
      statusCode,
      responseTime,
      error,
      failures,
      checkedAt,
      slot,
    });
  } catch (err: any) {
    if (err?.code === 11000) {
      // A retry of a check that was already saved. The earlier attempt may have died before
      // it looked at incidents, so do that now: it is safe to repeat.
      await evaluateAndAlert(config);
      return { status: "duplicate" };
    }
    throw err;
  }
  // Tell open dashboards right away; the incident check below can take a moment longer.
  publishLiveEvent({
    type: "check",
    userId: String(config.userId),
    apiConfigId: String(config._id),
    isUp,
    statusCode,
    responseTime,
    error,
    checkedAt: checkedAt.toISOString(),
  });
  // A problem with the certificate warning must not fail the check that was already saved.
  await handleCertificate(config, certExpiresAt).catch((err) =>
    reportError("Could not process the certificate of a monitor", err, { monitorId: String(config._id) })
  );
  await evaluateAndAlert(config);
  return { status: "recorded", isUp, statusCode, responseTime };
}

/**
 * Opens or closes the monitor's incident and queues the matching alerts. A failure to queue
 * the alerts is logged and not thrown: the incident is already saved, so a retry of this job
 * would find nothing to do, and the notification sweeper creates any alert that is missing.
 */
async function evaluateAndAlert(config: Parameters<typeof evaluateIncident>[0]) {
  const change = await evaluateIncident(config);
  if (change.action === "none") return;
  publishLiveEvent({
    type: "incident",
    userId: String(config.userId),
    apiConfigId: String(config._id),
    incidentId: change.incidentId,
    action: change.action,
  });
  try {
    await dispatchIncidentAlerts(change.incidentId, change.action === "opened" ? "incident_opened" : "incident_resolved");
  } catch (err) {
    log.warn("Could not queue alerts for an incident; the sweeper will retry", { err, incidentId: change.incidentId });
  }
}
