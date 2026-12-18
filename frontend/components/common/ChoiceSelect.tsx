"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

interface Props<T extends string | number> {
  id?: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly { value: T; label: string }[];
  className?: string;
  placeholder?: string;
  "aria-label"?: string;
}

/** A menu of a few fixed choices, text or numbers. */
export function ChoiceSelect<T extends string | number>({ id, value, onChange, options, className, placeholder, ...rest }: Props<T>) {
  return (
    <Select
      value={String(value)}
      onValueChange={(next) => {
        const picked = options.find((o) => String(o.value) === next);
        if (picked) onChange(picked.value);
      }}
    >
      <SelectTrigger id={id} aria-label={rest["aria-label"]} className={cn("w-full", className)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={String(o.value)}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
