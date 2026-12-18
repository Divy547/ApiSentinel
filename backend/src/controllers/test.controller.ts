import type { Request, Response } from "express";
import { executeApiTest } from "../services/apiExecuter.js";
import type { ApiTest } from "../types/apiTest.js";
import { ALLOWED_METHODS } from "../types/apiTest.js";
import { isValidUrl } from "../utils/validator.js";

export async function testApiController(req: Request, res: Response) {
    const body = (req.body ?? {}) as ApiTest;

    if (!body.method || !body.url) {
        return res.status(400).json({ success: false, error: "method and url are required fields" });
    }
    if (!ALLOWED_METHODS.includes(body.method)) {
        return res.status(400).json({ success: false, error: `method must be one of ${ALLOWED_METHODS.join(", ")}` });
    }
    if (!isValidUrl(body.url)) {
        return res.status(400).json({ success: false, error: "Invalid URL format" });
    }

    const result = await executeApiTest(body);
    if (result.error?.type === "BLOCKED_URL") {
        return res.status(400).json({ success: false, error: result.error.message });
    }
    return res.status(200).json(result);
}
