// Every time on the screen is written by these functions, in the time zone of the account.

type Input = string | number | Date;

const dayKey = (date: Date, timeZone?: string) => date.toLocaleDateString("en-CA", { timeZone });

export function formatTime(value: Input, timeZone?: string): string {
  return new Date(value).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone });
}

/** "19 Dec 2026". The year is left out when it is this one. */
export function formatDate(value: Input, timeZone?: string): string {
  const date = new Date(value);
  const sameYear = dayKey(date, timeZone).slice(0, 4) === dayKey(new Date(), timeZone).slice(0, 4);
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: sameYear ? undefined : "numeric",
    timeZone,
  });
}

/** "Today, 7:42 PM", "Yesterday, 7:42 PM", "16 Dec, 3:05 AM". */
export function formatDateTime(value: Input, timeZone?: string): string {
  const date = new Date(value);
  const day = dayKey(date, timeZone);
  const today = dayKey(new Date(), timeZone);
  const yesterday = new Date(new Date(`${today}T00:00:00Z`).getTime() - 1).toISOString().slice(0, 10);
  const label = day === today ? "Today" : day === yesterday ? "Yesterday" : formatDate(date, timeZone);
  return `${label}, ${formatTime(date, timeZone)}`;
}

/** How far ahead of UTC the zone is at that moment, in ms. */
function offsetMs(at: Date, timeZone?: string): number {
  if (!timeZone) return -at.getTimezoneOffset() * 60_000;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(at);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return wall - Math.floor(at.getTime() / 1000) * 1000;
}

/** Reads "2026-12-19T19:42" (a date or datetime-local input) as a time in the zone. */
export function fromInput(value: string, timeZone?: string): Date {
  const wall = new Date(`${value.length === 10 ? `${value}T00:00` : value}Z`).getTime();
  // The offset depends on the answer, so guess once and correct once (matters around clock changes).
  const guess = wall - offsetMs(new Date(wall), timeZone);
  return new Date(wall - offsetMs(new Date(guess), timeZone));
}

/** A moment as the value of a datetime-local input, on the clock of the zone. */
export function toInput(date: Date, timeZone?: string): string {
  return new Date(date.getTime() + offsetMs(date, timeZone)).toISOString().slice(0, 16);
}

/** Whole days from now; negative once it has passed. */
export const daysUntil = (value: Input) => Math.floor((new Date(value).getTime() - Date.now()) / (24 * 60 * 60_000));

/** Browsers still report a few zones by their old names. */
const RENAMED: Record<string, string> = {
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho Chi Minh",
  "Europe/Kiev": "Europe/Kyiv",
};

export const zoneLabel = (zone: string) => (RENAMED[zone] ?? zone).replace(/_/g, " ");

export const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
