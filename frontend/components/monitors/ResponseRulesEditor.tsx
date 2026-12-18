"use client";

import { useId } from "react";
import { Plus, Trash2 } from "lucide-react";
import { ChoiceSelect } from "@/components/common/ChoiceSelect";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { JsonRuleForm, RulesForm } from "@/utils/rulesForm";

const MAX_JSON_RULES = 5;
const MODES = [
  { value: "exists", label: "exists" },
  { value: "equals", label: "equals" },
] as const;

export default function ResponseRulesEditor({ value, onChange }: { value: RulesForm; onChange: (next: RulesForm) => void }) {
  const id = useId();
  const set = (patch: Partial<RulesForm>) => onChange({ ...value, ...patch });
  const setJson = (index: number, patch: Partial<JsonRuleForm>) =>
    set({ json: value.json.map((r, i) => (i === index ? { ...r, ...patch } : r)) });

  return (
    <div className="grid gap-5">
      <p className="text-sm text-muted-foreground">
        Leave these empty and any status from 200 to 499 counts as up. A check fails as soon as one rule is not met.
      </p>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={`${id}-status`}>Expected status codes</FieldLabel>
          <Input id={`${id}-status`} value={value.expectedStatus} onChange={(e) => set({ expectedStatus: e.target.value })} placeholder="200, 201" />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-ms`}>Answers within (ms)</FieldLabel>
          <Input id={`${id}-ms`} inputMode="numeric" value={value.maxResponseTimeMs} onChange={(e) => set({ maxResponseTimeMs: e.target.value })} placeholder="1000" />
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor={`${id}-body`}>The answer contains this text</FieldLabel>
        <Input id={`${id}-body`} value={value.bodyContains} onChange={(e) => set({ bodyContains: e.target.value })} placeholder='"status":"ok"' maxLength={200} className="font-mono" />
      </Field>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Values in the JSON</legend>
        {value.json.map((rule, i) => (
          <div key={i} className="flex flex-wrap gap-2 sm:flex-nowrap">
            <Input value={rule.path} onChange={(e) => setJson(i, { path: e.target.value })} placeholder="data.status" aria-label={`Path of value ${i + 1}`} className="min-w-40 flex-1 font-mono" />
            <ChoiceSelect value={rule.mode} onChange={(mode) => setJson(i, { mode })} options={MODES} aria-label={`Rule for value ${i + 1}`} className="w-28" />
            {rule.mode === "equals" && (
              <Input value={rule.value} onChange={(e) => setJson(i, { value: e.target.value })} placeholder="ok" aria-label={`Expected value ${i + 1}`} className="min-w-28 flex-1 font-mono" />
            )}
            <Button type="button" variant="ghost" size="icon" aria-label={`Remove value ${i + 1}`} onClick={() => set({ json: value.json.filter((_, at) => at !== i) })}>
              <Trash2 />
            </Button>
          </div>
        ))}
        {value.json.length > 0 && (
          <FieldDescription>
            Paths look like data.items[0].id. Write a value as it is (ok), or as JSON (42, true, null, &quot;42&quot;).
          </FieldDescription>
        )}
        {value.json.length < MAX_JSON_RULES && (
          <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => set({ json: [...value.json, { path: "", mode: "exists", value: "" }] })}>
            <Plus />
            Add value
          </Button>
        )}
      </fieldset>
    </div>
  );
}
