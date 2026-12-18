import type { Request, Response } from "express";
import { executeApiTest } from "../services/apiExecuter.js";
import { evaluateRules } from "../services/checkRules.js";
import type { ApiTest } from "../types/apiTest.js";
import { ALLOWED_METHODS } from "../types/apiTest.js";
import { isValidUrl } from "../utils/validator.js";
import { parseRules } from "../validation/rules.js";

/**
 * Runs a request once and reports what a monitor would conclude from it, without saving
 * anything. Used by the "Test now" button before a monitor is saved.
 */
export async function testApiController(req: Request, res: Response) {
    const { rules: rawRules, ...body } = (req.body ?? {}) as ApiTest & { rules?: unknown };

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
