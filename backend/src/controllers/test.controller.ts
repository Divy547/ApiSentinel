import type { Request, Response } from "express";
import { executeApiTest } from "../services/apiExecuter.js";
import { evaluateRules } from "../services/checkRules.js";
import type { ApiTest } from "../types/apiTest.js";
import { ALLOWED_METHODS } from "../types/apiTest.js";
import { isValidUrl } from "../utils/validator.js";
import { Types } from "mongoose";
import { ApiConfigModel } from "../models/apiConfig.models.js";
import { fillMaskedHeaders, MASK } from "../services/configSecrets.js";
import { SecretsError } from "../services/secrets.service.js";
import { parseRules } from "../validation/rules.js";

/**
 * Runs a request once and reports what a monitor would conclude from it, without saving
 * anything. Used by the "Test now" button before a monitor is saved.
 */
export async function testApiController(req: Request, res: Response) {
    const { rules: rawRules, configId, ...body } = (req.body ?? {}) as ApiTest & { rules?: unknown; configId?: unknown };

    if (!body.method || !body.url) {
        return res.status(400).json({ success: false, error: "method and url are required fields" });
    }
    if (!ALLOWED_METHODS.includes(body.method)) {
        return res.status(400).json({ success: false, error: `method must be one of ${ALLOWED_METHODS.join(", ")}` });
    }
    if (!isValidUrl(body.url)) {
        return res.status(400).json({ success: false, error: "Invalid URL format" });
    }
    const parsedRules = parseRules(rawRules);
    if (!parsedRules.ok) {
        return res.status(400).json({ success: false, error: parsedRules.message });
    }

    // Testing a saved monitor: headers shown as "********" stand for its saved values.
    if (body.headers && Object.values(body.headers).includes(MASK)) {
        const owned = typeof configId === "string" && Types.ObjectId.isValid(configId)
            ? await ApiConfigModel.findOne({ _id: configId, userId: req.auth!.userId })
            : null;
        let filled: Record<string, string> | null = null;
        try {
            filled = owned ? fillMaskedHeaders(body.headers, owned.headers, String(owned._id)) : null;
        } catch (err) {
            if (!(err instanceof SecretsError)) throw err;
            return res.status(500).json({ success: false, error: "A saved header could not be decrypted" });
        }
        if (!filled) {
            return res.status(400).json({ success: false, error: "A header has no saved value to use. Re-enter it." });
        }
        body.headers = filled;
    }

    const { rawBody, ...result } = await executeApiTest(body);
    if (result.error?.type === "BLOCKED_URL") {
        return res.status(400).json({ success: false, error: result.error.message });
    }

    // No answer at all is down. Otherwise the rules decide.
    const check =
        result.statusCode === null
            ? { passed: false, failures: [] }
            : evaluateRules(
                  { statusCode: result.statusCode, responseTime: result.responseTime, rawBody, bodyTruncated: result.bodyTruncated },
                  parsedRules.rules
              );
    return res.status(200).json({ ...result, isUp: check.passed, failures: check.failures });
}
