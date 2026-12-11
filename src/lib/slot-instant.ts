import {
  isRealDate,
  parseTimeValue,
  pairedTimeField,
  type AnchorCandidate,
} from './reminder-fields';

/**
 * When a slot happens, as `YYYY-MM-DDTHH:MM` in UTC: the date field `dateRef`
 * names, the time field paired with it (its start, for a time with an end),
 * and 12:00 for a slot with no time.
 * Null when the slot has no real date. A value that isn't a string counts as
 * blank, since the services never store one.
 *
 * The one copy of the rule: `extractSlotAt` (src/services/slot-fields.ts)
 * builds `slots.slot_at` from it, and the Build tab compares two of these to
 * tell whether a save moved the slot as the server will see it. A string
 * rather than a Date, so the Build tab can compare without a timezone. Noon
 * is not a sentinel: a genuine `12:00` slot gives the same answer, so anything
 * that must know whether a slot has a time of day asks `slotTimeOfDay`. Its
 * own file rather than src/lib/reminder-fields.ts, which the public signup
 * page loads, so only the Build tab and the server load it.
 */
export function slotInstantOf(
  dateRef: string,
  fields: readonly AnchorCandidate[],
  values: Record<string, unknown>,
): string | null {
  const dateField = fields.find((f) => f.fieldType === 'date' && f.ref === dateRef) ?? null;
  const date = dateField ? values[dateField.ref] : undefined;
  if (typeof date !== 'string' || !isRealDate(date)) return null;
  const timeField = pairedTimeField(dateField, fields);
  const time = timeField ? parseTimeValue(values[timeField.ref]) : null;
  return `${date}T${time?.start ?? '12:00'}`;
}
