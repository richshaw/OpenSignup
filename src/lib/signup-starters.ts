import { type CatalogLocale, isShipped } from '@/i18n/config';
import { configFor, sanitizeEnumChoices, type FieldType } from '@/schemas/slot-field-basics';
import type { SlotFieldConfig, SlotFieldInput } from '@/schemas/slot-fields';
import { addDays, daysBetween, earliestDate, shiftSlotDates } from './shift-dates';
import type { SignupTemplate } from './signup-templates';
import { SITE_STARTERS } from './site-starters';

/**
 * A ready-made example signup a site offers, which an organizer turns into a
 * draft of their own in one click: a link to New signup with `?starter=` and
 * its key shows it with "Make my copy" (from a worked example on one of the
 * site's own pages, say). A site lists its starters in
 * `src/lib/site-starters.ts`; OpenSignup has none of its own.
 *
 * It's written the way a signup is made: its fields, then its slots with
 * their values by field ref. Everything in it is the site's own words, in
 * its `locale`, and a copy reads in that language too, whoever makes it.
 * `src/lib/site-starters.test.ts` makes a draft of each registered starter
 * and runs it through the checks a new signup goes through, so a starter that
 * a signup couldn't be made from fails the tests, not an organizer.
 */
export interface SignupStarter {
  /**
   * What `?starter=` names it by, and what `signup.created` records for a
   * signup made from it: lowercase letters, digits and single hyphens, unique
   * among the site's starters. Kept short, since it travels through the
   * sign-in link.
   */
  key: string;
  /**
   * The language its words are in, which the signup made from it stores. One
   * that has shipped to participants: a starter in any other isn't offered.
   */
  locale: CatalogLocale;
  title: string;
  description?: string;
  fields: StarterField[];
  slots: StarterSlot[];
  /** The ref of the field its slots are grouped by, as Group slots by sets it. */
  groupBy?: string;
  /**
   * The ref of the date field its slots' times, and so their reminders, are
   * taken from (`reminderFromFieldRef`). Left out, the first date field.
   */
  dateAnchor?: string;
}

/** One field of a starter: a column of its slots. */
export interface StarterField {
  /** What the slots' values are keyed by: lowercase letters, digits and single hyphens. */
  ref: string;
  label: string;
  fieldType: FieldType;
  /**
   * Its settings, as a field's are stored. Left out, the ones a new field of
   * its type starts with (`configFor`); a List's choices, left out, are the
   * values its slots give it, in the order they first come.
   */
  config?: StarterFieldConfig;
}

/** A field's settings, as `SlotFieldConfig` has them, but a List may leave its choices out. */
export type StarterFieldConfig =
  | Exclude<SlotFieldConfig, { fieldType: 'enum' }>
  | { fieldType: 'enum'; choices?: string[] };

/** One slot of a starter. */
export interface StarterSlot {
  /**
   * Its value in each field, by ref, as a slot stores them: a date as
   * YYYY-MM-DD, a time as HH:MM, a number as a number, a List's value as one
   * of its choices.
   */
  values: Record<string, string | number>;
  /** How many people it takes; null for no limit. */
  capacity: number | null;
  /**
   * How many of its spots the example shows as taken, for a page that draws
   * it half full. Never copied: a signup made from it starts with nobody.
   */
  taken?: number;
}

/** What `createSignup` takes to make a draft from a starter (`toDraft`). */
export interface StarterDraft {
  input: {
    title: string;
    description: string;
    settings: { groupByFieldRefs?: string[]; reminderFromFieldRef?: string };
  };
  template: SignupTemplate;
}

/**
 * The fewest days after today a draft's first date falls on: a week, so the
 * organizer has time to change it and send the link.
 */
const MIN_DAYS_AHEAD = 7;

/**
 * A starter as a new signup takes it: its title, description, grouping and
 * date anchor as the signup's own, and its fields and slots as the template
 * `createSignup` writes them (template id `starter`). The spots an example
 * shows as taken are left out, and a List with no choices gets its slots'
 * values as them.
 *
 * Its dates move forward by whole weeks, all by the same number, until the
 * earliest is at least a week after `today` (YYYY-MM-DD): to the first of its
 * own weekday from then. So a Friday example stays on Fridays, and the days
 * between its dates stay as they were. Dates already a week or more ahead
 * stay where they are. Times and other fields don't move (`shiftSlotDates`).
 */
export function toDraft(starter: SignupStarter, today: string): StarterDraft {
  const fields: SlotFieldInput[] = starter.fields.map((field, index) => ({
    ref: field.ref,
    label: field.label,
    fieldType: field.fieldType,
    sortOrder: index,
    config: configOf(field, starter.slots),
  }));
  const dateRefs = starter.fields.filter((f) => f.fieldType === 'date').map((f) => f.ref);
  const values = starter.slots.map((slot) => slot.values);
  const earliest = earliestDate(values, dateRefs);
  const moved =
    earliest === null
      ? values.map((slot) => ({ ...slot }))
      : shiftSlotDates(values, dateRefs, addDays(earliest, weeksForward(earliest, today))).values;
  return {
    input: {
      title: starter.title,
      description: starter.description ?? '',
      settings: {
        ...(starter.groupBy === undefined ? {} : { groupByFieldRefs: [starter.groupBy] }),
        ...(starter.dateAnchor === undefined ? {} : { reminderFromFieldRef: starter.dateAnchor }),
      },
    },
    template: {
      id: 'starter',
      fields,
      slots: starter.slots.map((slot, index) => ({
        values: moved[index] ?? {},
        capacity: slot.capacity,
        sortOrder: index,
      })),
    },
  };
}

/**
 * The site's starter `key` names, or null: none has it (or `key` isn't one
 * string, as a query value repeated is not), or its language hasn't shipped
 * to participants, so no signup can be made in it.
 */
export function findStarter(key: unknown): SignupStarter | null {
  if (typeof key !== 'string') return null;
  const starter = SITE_STARTERS.find((s) => s.key === key);
  return starter && isShipped('participant', starter.locale) ? starter : null;
}

/** The days to move a date by, a whole number of weeks, so it lands a week or more after `today`. */
function weeksForward(earliest: string, today: string): number {
  const short = daysBetween(earliest, addDays(today, MIN_DAYS_AHEAD));
  return short <= 0 ? 0 : Math.ceil(short / 7) * 7;
}

/** A field's settings: the starter's, with a List's choices filled in from its slots when it gives none. */
function configOf(field: StarterField, slots: readonly StarterSlot[]): SlotFieldConfig {
  const { config } = field;
  if (config?.fieldType === 'enum') {
    return { fieldType: 'enum', choices: config.choices ?? choicesFromSlots(field.ref, slots) };
  }
  if (config) return config;
  return configFor(
    field.fieldType,
    field.fieldType === 'enum' ? choicesFromSlots(field.ref, slots) : undefined,
  );
}

/** The values the slots give a List, trimmed, in the order they first come, each once. */
function choicesFromSlots(ref: string, slots: readonly StarterSlot[]): string[] {
  return sanitizeEnumChoices(
    slots.flatMap((slot) => {
      const value = slot.values[ref];
      return typeof value === 'string' ? [value] : [];
    }),
  );
}
