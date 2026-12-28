/**
 * Turning a slot's field values into the label a person sees.
 *
 * Lives in `src/lib` because both the participant page and the outgoing emails
 * need it, and they must agree: a slot called "Front Desk Shift" on the page
 * has to be "Front Desk Shift" in the reminder too. `slots.ref` is not a
 * substitute — it is a slugified, collision-suffixed key
 * (`front-desk-shift-2026-08-30`, `cookies-2`), fine as an identifier and
 * wrong in front of a participant.
 */

import type { CatalogLocale } from '@/i18n/config';
import { TIME_ZONE } from '@/i18n/time-zone';
import { isBlankSlotValue } from '@/lib/blank-slot-value';
import { formatMoney } from '@/lib/money';
import { isRealDate, parseTimeValue } from '@/lib/reminder-fields';
import { utcDay } from '@/lib/shift-dates';
import type { SlotFieldConfig } from '@/schemas/slot-fields';

/** The shape both `SlotFieldDefinition` and the view's field type satisfy. */
export interface LabelledField {
  ref: string;
  label: string;
  fieldType: string;
  /** Read for a Money field's currency. Without it an amount shows as a bare number. */
  config?: SlotFieldConfig;
}

/*
 * The formatters below take the reader's language as `locale`: a language
 * OpenSignup has a catalog for ('en', 'sv'), so never a regional tag, which
 * would miss the English clock below, or a malformed one, which `Intl` would
 * throw on. Slot dates and times are wall-clock values with no zone of their
 * own, so each is built from its parts as a UTC moment and formatted in UTC
 * (`TIME_ZONE`): neither the server's zone nor the browser's can move it to
 * another day or hour.
 *
 * Building an `Intl.DateTimeFormat` costs far more than formatting with one,
 * and a long signup formats hundreds of values per render, so each language's
 * formatter is built once and kept for the life of the process.
 */

const dateFormats = new Map<CatalogLocale, Intl.DateTimeFormat>();
const timeFormats = new Map<CatalogLocale, Intl.DateTimeFormat>();

function dateFormat(locale: CatalogLocale): Intl.DateTimeFormat {
  let format = dateFormats.get(locale);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      timeZone: TIME_ZONE,
    });
    dateFormats.set(locale, format);
  }
  return format;
}

function timeFormat(locale: CatalogLocale): Intl.DateTimeFormat {
  let format = timeFormats.get(locale);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone: TIME_ZONE });
    timeFormats.set(locale, format);
  }
  return format;
}

/**
 * A `date` field's stored YYYY-MM-DD as people read it: "Sat, Apr 25" in
 * English, "lör 3 maj" in Swedish. Null for anything else, a day that doesn't
 * exist (Feb 31) included: a stored value always has that shape, and parsing
 * any other string with `new Date()` would read a half-typed "Sat, Nov 14" as
 * a day in 2001, in whatever zone the code runs in.
 */
export function formatSlotDate(
  iso: string | null | undefined,
  locale: CatalogLocale,
): string | null {
  if (!iso || !isRealDate(iso)) return null;
  return dateFormat(locale).format(utcDay(iso));
}

/** The en dash between a slot's start and end time, on the page and in the Build tab. */
export const TIME_RANGE_DASH = '–';

/**
 * A `time` field's stored value as people read it: a 24-hour HH:MM, or a start
 * and end ("09:00-12:00") for a slot with an end time, joined by an en dash
 * ("9:00 AM – 12:00 PM") in every language. Each language gets its own short
 * time from `Intl` ("18:30" in Swedish), except English, which keeps the
 * 12-hour clock it has always had ("18:30" → "6:30 PM") written out here:
 * which space `Intl` puts before PM depends on the runtime's ICU (Node's is a
 * narrow U+202F), so a page could read differently on the server and in the
 * browser. Ours is a no-break space, so a narrow column never strands "PM",
 * and the space before the dash doesn't break either, so a line never starts
 * with it. Null for a value that isn't a time.
 */
export function formatSlotTime(
  value: string | null | undefined,
  locale: CatalogLocale,
): string | null {
  const time = parseTimeValue(value);
  if (!time) return null;
  const clock = (hhmm: string) => {
    const hour = Number(hhmm.slice(0, 2));
    if (locale !== 'en') {
      return timeFormat(locale).format(Date.UTC(1970, 0, 1, hour, Number(hhmm.slice(3))));
    }
    return `${hour % 12 || 12}:${hhmm.slice(3)}\u00a0${hour < 12 ? 'AM' : 'PM'}`;
  };
  return time.end
    ? `${clock(time.start)}\u00a0${TIME_RANGE_DASH} ${clock(time.end)}`
    : clock(time.start);
}

/**
 * Returns the first field in definition order, skipping the group field.
 * Returns null if every field is the group field (or there are no fields).
 */
export function pickPrimaryField<F extends LabelledField>(
  fields: readonly F[],
  groupRef?: string | null,
): F | null {
  for (const f of fields) {
    if (f.ref === groupRef) continue;
    return f;
  }
  return null;
}

export function renderFieldValue(
  field: LabelledField,
  raw: unknown,
  locale: CatalogLocale,
): string | null {
  if (isBlankSlotValue(raw)) return null;
  // A value the formatter can't read, like a half-typed "Sat, Nov 14" in a
  // date field, shows as it was typed.
  if (field.fieldType === 'date') {
    const formatted = formatSlotDate(String(raw), locale);
    if (formatted) return formatted;
  }
  if (field.fieldType === 'time') {
    const formatted = formatSlotTime(String(raw), locale);
    if (formatted) return formatted;
  }
  if (field.config?.fieldType === 'money') {
    // The Build tab holds every value as a string, an amount included.
    const amount = Number(raw);
    if (Number.isFinite(amount)) return formatMoney(amount, field.config.currency, locale);
  }
  return String(raw);
}

/**
 * A slot's values as its row on the signup's page shows them under its title:
 * every field but the title field (`primaryRef`) and the group field
 * (`groupRef`), in definition order, rendered by `renderFieldValue`, blanks
 * left out. The page, its printed sheet and the example signups' previews all
 * read a slot's other values from here, so they agree.
 */
export function buildMetaSegments({
  fields,
  slot,
  primaryRef,
  groupRef,
  locale,
}: {
  fields: readonly LabelledField[];
  slot: { values: Record<string, unknown> };
  primaryRef?: string | null;
  groupRef?: string | null;
  locale: CatalogLocale;
}): string[] {
  const others = fields.filter((f) => f.ref !== primaryRef && f.ref !== groupRef);
  return slotDetails(others, slot.values, locale).map((detail) => detail.value);
}

/** One printable `Label: value` line from a slot's field values. */
export interface SlotDetail {
  label: string;
  value: string;
}

/**
 * Every field the organizer defined that this slot has a value for, in
 * definition order, ready to print as `Label: value`.
 *
 * Deliberately singles out nothing. The emails used to name one "primary"
 * field as a "What:" line and derive a separate "When:" line from
 * `slots.slot_at`, which guessed wrong the moment that primary field *was* the
 * date or time: a signup grouped by date sent "What: 13:00" above "When:
 * Wednesday, September 9 at 1:00 PM", and dropped every other field the
 * organizer had asked about. Printing all of them needs no rule to get right.
 *
 * The values are rendered exactly as the public page renders them
 * (`renderFieldValue`), so a slot reads the same in the inbox as on the page.
 */
export function slotDetails(
  fields: readonly LabelledField[],
  values: Record<string, unknown>,
  locale: CatalogLocale,
): SlotDetail[] {
  const out: SlotDetail[] = [];
  for (const field of fields) {
    const value = renderFieldValue(field, values[field.ref], locale);
    if (!value) continue;
    out.push({ label: field.label, value });
  }
  return out;
}
