"use client";

import { useMemo } from "react";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { browserTimeZone, zoneLabel } from "@/utils/dates";

/** A native menu: 400 zones are easiest to find with the search each device already has. */
export function TimeZoneSelect({ id, value, onChange }: { id: string; value: string; onChange: (zone: string) => void }) {
  const zones = useMemo(() => {
    const all = new Set([...Intl.supportedValuesOf("timeZone"), "UTC", browserTimeZone(), value]);
    return [...all].map((zone) => ({ zone, label: zoneLabel(zone) })).sort((a, b) => a.label.localeCompare(b.label));
  }, [value]);
  return (
    <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      {zones.map(({ zone, label }) => (
        <NativeSelectOption key={zone} value={zone}>
          {label}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}
