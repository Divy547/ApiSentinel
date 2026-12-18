"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { EyeIcon } from "@/components/icons/eye";
import { EyeOffIcon } from "@/components/icons/eye-off";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { cn } from "@/lib/utils";

const MIN_LENGTH = 10;

interface Props {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Choosing a new password: asks for the minimum length and says how far along it is. */
  isNew?: boolean;
  hint?: string;
  labelAside?: React.ReactNode;
}

export function PasswordInput({ id, label, value, onChange, isNew, hint, labelAside }: Props) {
  const [shown, setShown] = useState(false);
  const missing = MIN_LENGTH - value.length;
  const ok = missing <= 0;
  return (
    <Field>
      <div className="flex items-center justify-between gap-3">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {labelAside}
      </div>
      <InputGroup className="bg-card">
        <InputGroupInput
          id={id}
          name={id}
          type={shown ? "text" : "password"}
          autoComplete={isNew ? "new-password" : "current-password"}
          autoCapitalize="none"
          spellCheck={false}
          required
          minLength={isNew ? MIN_LENGTH : undefined}
          maxLength={128}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby={isNew ? `${id}-hint` : undefined}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            aria-label={shown ? "Hide password" : "Show password"}
            onClick={() => setShown(!shown)}
          >
            {shown ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {isNew && (
        <FieldDescription id={`${id}-hint`} className={cn("flex items-center gap-1.5", ok && "text-ok")}>
          {ok && <Check className="size-4" aria-hidden />}
          {ok ? "Long enough" : value ? `${missing} more character${missing === 1 ? "" : "s"}` : `At least ${MIN_LENGTH} characters`}
          {hint && <span className="text-muted-foreground">{hint}</span>}
        </FieldDescription>
      )}
    </Field>
  );
}
