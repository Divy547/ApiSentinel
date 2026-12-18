/** Escapes text for HTML. Names and error messages come from users and monitored sites: never trust them. */
export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** A moment in the reader's time zone, always with the zone: "19 Dec 2026, 7:42 PM (GMT+5:30)". UTC when none is set. */
export function formatTime(date: Date, timeZone?: string | null): string {
  const render = (zone: string) => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZoneName: 'shortOffset',
    }).formatToParts(date);
    const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
    // en-GB writes 12 o'clock as "0" with hour12 in some engines, and the zone of UTC as "GMT", "GMT+0" or "UTC".
    const hour = get('hour') === '0' ? '12' : get('hour');
    const offset = /^(GMT|UTC)([+-]0)?$/.test(get('timeZoneName')) ? 'UTC' : get('timeZoneName');
    return `${get('day')} ${get('month').slice(0, 3)} ${get('year')}, ${hour}:${get('minute')} ${get('dayPeriod').toUpperCase()} (${offset})`;
  };
  try {
    return render(timeZone || 'UTC');
  } catch {
    return render('UTC'); // a stored name this server no longer knows must not stop an alert
  }
}
