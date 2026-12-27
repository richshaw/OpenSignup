import { isRealDate } from './reminder-fields';

/**
 * Moving a signup's dates to another first day, for a copy of it that runs
 * again ("Make a copy" on the Settings tab). Dates are YYYY-MM-DD days with no
 * time zone, as a date field stores them, so the sums are done in UTC, where a
 * day is always 24 hours and a clock change can't make one short.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The fields whose values a copy moves: every date field, by ref, in the
 * order given. Run it again's Settings card and the copy it makes, and a
 * site's examples and their preview, all ask this, so they agree on what
 * moves.
 */
export function dateFieldRefs(fields: readonly { ref: string; fieldType: string }[]): string[] {
  return fields.filter((f) => f.fieldType === 'date').map((f) => f.ref);
}

/**
 * Today as a YYYY-MM-DD day in UTC, the day a copy's dates are measured
 * from: the server knows no other zone. The page that shows a copy's dates
 * and the service that makes it both ask this, so they agree on whether a
 * date has passed.
 */
export function todayUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * A YYYY-MM-DD day as the milliseconds of its midnight in UTC, or `NaN` when
 * the year, month or day is missing. Only for a date `isRealDate` has passed:
 * `Date.UTC` reads the years 0 to 99 as 1900 to 1999, and what rules those out
 * is `isRealDate` taking nothing before 1900. (`isCalendarDate` in
 * `reminder-fields.ts`, which does take them, avoids `Date.UTC` for this.)
 */
export function utcDay(date: string): number {
  const [year = NaN, month = NaN, day = NaN] = date
    .split('-')
    .map((part) => Number.parseInt(part, 10));
  return Date.UTC(year, month - 1, day);
}

/** Whole days from `from` to `to`, negative when `to` is the earlier one. */
export function daysBetween(from: string, to: string): number {
  return Math.round((utcDay(to) - utcDay(from)) / DAY_MS);
}

/** `date` moved by `days` whole days, forward or (negative) back. */
export function addDays(date: string, days: number): string {
  const at = new Date(utcDay(date) + days * DAY_MS);
  const y = String(at.getUTCFullYear()).padStart(4, '0');
  const m = String(at.getUTCMonth() + 1).padStart(2, '0');
  const d = String(at.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Whether what a date field has stored is a real date, and so one that can be
 * moved to another day.
 */
export function dateValue(value: unknown): value is string {
  return typeof value === 'string' && isRealDate(value);
}

/**
 * The earliest and latest real dates any slot has in any of the fields
 * `dateRefs` names, or null when none has one. Blank values, and values that
 * aren't a real date (text left from before the field was a date, a year
 * before 1900), don't count.
 */
export function dateRange(
  slots: readonly Record<string, unknown>[],
  dateRefs: readonly string[],
): { first: string; last: string } | null {
  let range: { first: string; last: string } | null = null;
  for (const values of slots) {
    for (const ref of dateRefs) {
      const value = values[ref];
      if (!dateValue(value)) continue;
      // YYYY-MM-DD strings sort in date order.
      if (range === null) range = { first: value, last: value };
      else if (value < range.first) range.first = value;
      else if (value > range.last) range.last = value;
    }
  }
  return range;
}

/** The earliest date of `dateRange`, or null when no slot has one. */
export function earliestDate(
  slots: readonly Record<string, unknown>[],
  dateRefs: readonly string[],
): string | null {
  return dateRange(slots, dateRefs)?.first ?? null;
}

/**
 * Each slot's values with every date in `dateRefs` moved by the same whole
 * number of days, the days from the earliest of them (`earliestDate`) to
 * `firstDate`. So the earliest lands on `firstDate`, and the days between any
 * two dates stay as they were: a weekly signup stays weekly, on the same
 * weekday when the move is a whole number of weeks. `days` is that number,
 * negative for a move back and 0 when nothing moved (no slot has a date, or
 * the earliest is `firstDate` already).
 *
 * Every other value is left as it is: other fields, blank values, and a value
 * in a date field that isn't a real date. A time, or a date written as text
 * ("Sat 9am"), doesn't move. The values passed in aren't changed.
 */
export function shiftSlotDates(
  slots: readonly Record<string, unknown>[],
  dateRefs: readonly string[],
  firstDate: string,
): { values: Record<string, unknown>[]; days: number } {
  const earliest = earliestDate(slots, dateRefs);
  const days = earliest === null ? 0 : daysBetween(earliest, firstDate);
  if (days === 0) return { values: slots.map((values) => ({ ...values })), days };
  const values = slots.map((slot) => {
    const moved = { ...slot };
    for (const ref of dateRefs) {
      const value = slot[ref];
      if (dateValue(value)) moved[ref] = addDays(value, days);
    }
    return moved;
  });
  return { values, days };
}
