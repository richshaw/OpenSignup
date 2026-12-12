/**
 * The day `at` falls on, as the printed sheet's last line says it ("December
 * 3, 2026", "3 december 2026"), in `timeZone`, or in the browser's own zone
 * when it's left out. The server prints it in UTC, as it knows no other zone;
 * the browser prints it again in its own (`LocalDay`), so a sheet printed in
 * the evening in the Americas doesn't carry tomorrow's date.
 *
 * Imports nothing, so the browser code that formats it brings nothing along.
 */
export function printedDay(at: Date, locale: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    ...(timeZone ? { timeZone } : {}),
  }).format(at);
}
