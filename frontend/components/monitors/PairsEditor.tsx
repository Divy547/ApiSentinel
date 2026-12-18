"use client";

import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type Pair = { key: string; value: string };

interface Props {
  legend: string;
  /** One of them, for labels: "header". */
  noun: string;
  hint?: string;
  pairs: Pair[];
  onChange: (pairs: Pair[]) => void;
}

/** Names with values: headers or query parameters. */
export function PairsEditor({ legend, noun, hint, pairs, onChange }: Props) {
  const set = (index: number, patch: Partial<Pair>) => onChange(pairs.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      {hint && <p className="-mt-1 text-sm text-muted-foreground">{hint}</p>}
      {pairs.map((pair, i) => (
        <div key={i} className="flex gap-2">
          <Input value={pair.key} onChange={(e) => set(i, { key: e.target.value })} placeholder="Name" aria-label={`Name of ${noun} ${i + 1}`} className="min-w-0 flex-1 font-mono" />
          <Input value={pair.value} onChange={(e) => set(i, { value: e.target.value })} placeholder="Value" aria-label={`Value of ${noun} ${i + 1}`} className="min-w-0 flex-1 font-mono" />
          <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${noun} ${i + 1}`} onClick={() => onChange(pairs.filter((_, at) => at !== i))}>
            <Trash2 />
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => onChange([...pairs, { key: "", value: "" }])}>
        <Plus />
        Add {noun}
      </Button>
    </fieldset>
  );
}
