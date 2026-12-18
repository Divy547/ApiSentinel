// Response rules as the form edits them (all text), and their conversion to and from the API shape.

export type JsonRuleForm = { path: string; mode: "exists" | "equals"; value: string };

export type RulesForm = {
  expectedStatus: string; // "200, 201"
  maxResponseTimeMs: string;
  bodyContains: string;
  json: JsonRuleForm[];
};

export type RulesPayload = {
  expectedStatus?: number[];
  maxResponseTimeMs?: number;
  bodyContains?: string;
  json?: { path: string; mode: "exists" | "equals"; value?: unknown }[];
};

export const emptyRulesForm = (): RulesForm => ({
  expectedStatus: "",
  maxResponseTimeMs: "",
  bodyContains: "",
  json: [],
});

export function rulesToForm(rules?: RulesPayload | null): RulesForm {
  if (!rules) return emptyRulesForm();
  return {
    expectedStatus: (rules.expectedStatus ?? []).join(", "),
    maxResponseTimeMs: rules.maxResponseTimeMs != null ? String(rules.maxResponseTimeMs) : "",
    bodyContains: rules.bodyContains ?? "",
    json: (rules.json ?? []).map((r) => ({
      path: r.path,
      mode: r.mode,
      value: r.mode === "equals" ? JSON.stringify(r.value) : "",
    })),
  };
}

/** "ok" is taken as the text ok; 42, true, null and "quoted" or [1] are taken as JSON. */
function parseValue(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export function formToRules(form: RulesForm): { ok: true; rules: RulesPayload } | { ok: false; error: string } {
  const rules: RulesPayload = {};

  const codes = form.expectedStatus
    .split(/[,\s]+/)
    .filter(Boolean)
    .map(Number);
  if (codes.some((c) => !Number.isInteger(c) || c < 100 || c > 599)) {
    return { ok: false, error: "Expected status codes must be whole numbers from 100 to 599, like 200, 201." };
  }
  if (codes.length) rules.expectedStatus = codes;

  if (form.maxResponseTimeMs.trim()) {
    const ms = Number(form.maxResponseTimeMs);
    if (!Number.isInteger(ms) || ms < 1 || ms > 60000) {
      return { ok: false, error: "Maximum response time must be a whole number of milliseconds, 1 to 60000." };
    }
    rules.maxResponseTimeMs = ms;
  }

  if (form.bodyContains) rules.bodyContains = form.bodyContains;

  const json = form.json
    .filter((r) => r.path.trim())
    .map((r) =>
      r.mode === "exists"
        ? { path: r.path.trim(), mode: "exists" as const }
        : { path: r.path.trim(), mode: "equals" as const, value: parseValue(r.value) }
    );
  if (json.length) rules.json = json;

  return { ok: true, rules };
}
