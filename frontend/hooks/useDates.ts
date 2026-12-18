"use client";

import { useMemo } from "react";
import { useAuth } from "@/context/AuthProvider";
import { formatDate, formatDateTime, formatTime, fromInput, toInput } from "@/utils/dates";

/** The date functions, set to the time zone of the account (the browser's when the account has none). */
export function useDates() {
  const timeZone = useAuth().user?.timeZone ?? undefined;
  return useMemo(
    () => ({
      timeZone,
      date: (value: string | number | Date) => formatDate(value, timeZone),
      time: (value: string | number | Date) => formatTime(value, timeZone),
      dateTime: (value: string | number | Date) => formatDateTime(value, timeZone),
      fromInput: (value: string) => fromInput(value, timeZone),
      toInput: (value: Date) => toInput(value, timeZone),
    }),
    [timeZone]
  );
}
