import type { Db } from '@/db/client';
import type { Signup as SignupRow } from '@/db/schema/signups';
import { copiedSignupLocale } from '@/i18n/locale';
import { serviceError, type ServiceError } from '@/lib/errors';
import { log } from '@/lib/log';
import { parseInputSafe } from '@/lib/parse';
import { requireOrganizerId, requireWorkspaceWrite, type Actor } from '@/lib/policy';
import { consumeRateLimit, RateLimits } from '@/lib/rate-limit';
import { err, type Result } from '@/lib/result';
import { isCalendarDate, isRealDate, MIN_DATE_YEAR } from '@/lib/reminder-fields';
import type { RunAgainEntryPoint } from '@/lib/run-again';
import { shiftSlotDates } from '@/lib/shift-dates';
import type { SignupTemplate } from '@/lib/signup-templates';
import { sanitizeEnumChoices, type SlotFieldDefinition } from '@/schemas/slot-fields';
import {
  SIGNUP_INPUT_REASONS,
  SignupCopyInputSchema,
  type StoredSignupSettings,
} from '@/schemas/signups';
import { readLiveSignup } from './locks';
import { createSignup } from './signups';
import { listFieldsForSignup, validSlotValues } from './slot-fields';
import { listSlotsForSignup } from './slots';

/**
 * Make a new draft from a signup, to run it again: the same tags, fields,
 * slots (their values and spots, in the order they're shown) and settings,
 * under `title`, else the original's, and with `description`, else the
 * original's, so the organizer can change any dates it gives as they move
 * the slots'. Nothing about the people comes along: no sign-ups, no activity,
 * and no closing time, since that was for the original's run. Every slot
 * starts open. The original is left as it is. With `firstDate`, every date in
 * the slots moves by the same number of
 * days, so the earliest falls on it (`shiftSlotDates`); the slots are created
 * the way every new signup's are (`createSignup`), so their instants, and the
 * reminders timed from them, follow the moved dates. A first date before
 * `opts.today` (a UTC day, as the server knows no other zone; today itself is
 * taken) is refused as `first_date_passed`: a signup is run again for dates
 * ahead, and slot dates show no year, so one typed a year out reads right
 * everywhere but the calendar. Leaving it out keeps the dates, passed or not.
 *
 * The copy goes in the original's workspace, so it takes write access there:
 * a viewer can see the signup but not make another. Once the guard and the
 * input's checks pass (a first date that would carry a later date past
 * 9999-12-31 among them), it charges the per-organizer create quota the New
 * signup form, `POST /api/signups` and the AI connector's `create_signup`
 * charge, so a copy is no way round it. Charged here rather than by each
 * caller, since every caller would have to remember it.
 *
 * Its language is the one the original reads in (`copiedSignupLocale`), so
 * the copy's pages and emails are in the same language as the original's,
 * whatever the language of the account of whoever makes it. A stored value its
 * field would now refuse (a date before the earliest year a date can have, say)
 * is left blank in the copy rather than refusing the whole copy, and logged; a
 * List's value is trimmed first, as its choices now are (`validSlotValues`).
 *
 * `signup.created` records `templateId: 'copy'`, the original's id as
 * `copiedFrom`, how many days the dates moved as `shiftedDays` (0 when they
 * didn't), and `opts.via`, where the organizer chose Run it again, when they
 * came to the copy that way.
 */
export async function copySignup(
  db: Db,
  actor: Actor,
  signupId: string,
  rawInput: unknown,
  opts: { via?: RunAgainEntryPoint | undefined; today?: string } = {},
): Promise<Result<SignupRow, ServiceError>> {
  const source = await readLiveSignup(db, signupId);
  if (!source) return err(serviceError('not_found', 'signup not found'));
  const { workspaceId } = source;
  requireWorkspaceWrite(actor, workspaceId);
  // The guard refuses a signup with no workspace; this tells TypeScript so.
  if (workspaceId === null) return err(serviceError('not_found', 'signup not found'));

  const input = parseInputSafe(SignupCopyInputSchema, rawInput, SIGNUP_INPUT_REASONS);
  if (!input.ok) return input;
  const { title = source.title, description = source.description, firstDate } = input.value;
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const refused = checkFirstDate(firstDate, today);
  if (refused) return err(refused);

  const [storedFields, storedSlots] = await Promise.all([
    listFieldsForSignup(db, source.id),
    listSlotsForSignup(db, source.id),
  ]);
  const fields = storedFields.map(copyOfField);
  let dropped = 0;
  const kept = storedSlots.map((slot) => {
    const valid = validSlotValues(fields, slot.values);
    dropped += valid.dropped;
    return valid.values;
  });
  if (dropped > 0) {
    log.warn({ signupId: source.id, dropped }, 'copySignup: left out values their fields refuse');
  }
  const dateRefs = fields.filter((f) => f.fieldType === 'date').map((f) => f.ref);
  const shifted =
    firstDate === undefined ? { values: kept, days: 0 } : shiftSlotDates(kept, dateRefs, firstDate);
  // Every date kept is a real one, and none moves before the first date, so
  // a date that isn't real now went past the last day a date can have.
  // Refused here, before the quota is charged, rather than by createSignup.
  if (shifted.values.some((values) => dateRefs.some((ref) => !isMovedDate(values[ref])))) {
    return err(
      serviceError('invalid_input', 'firstDate would move a date past 9999-12-31', {
        field: 'firstDate',
        received: firstDate,
      }),
    );
  }

  await consumeRateLimit(db, RateLimits.signupCreatePerOrganizer, requireOrganizerId(actor));

  const template: SignupTemplate = {
    id: 'copy',
    fields: fields.map(({ id: _id, ...field }) => field),
    // Numbered in the order they're shown, so the copy shows them in it too.
    slots: storedSlots.map((slot, index) => ({
      values: shifted.values[index] ?? {},
      capacity: slot.capacity,
      sortOrder: index,
    })),
  };
  return createSignup(
    db,
    actor,
    workspaceId,
    {
      title,
      description,
      tags: source.tags,
      settings: copiedSettings(source.settings, fields),
    },
    { template, copy: { from: source.id, shiftedDays: shifted.days, via: opts.via } },
  );
}

/** A moved value of a date field: blank, or a real date as a date field stores it. */
function isMovedDate(value: unknown): boolean {
  return value === undefined || (typeof value === 'string' && isCalendarDate(value));
}

/**
 * Null for a first date that is a real day in `MIN_DATE_YEAR` or later and
 * not before `today`, or none, else why it's refused: as a date field's value
 * would be, or as one that has passed.
 */
function checkFirstDate(firstDate: string | undefined, today: string): ServiceError | null {
  if (firstDate === undefined) return null;
  if (!isCalendarDate(firstDate)) {
    return serviceError('invalid_input', 'firstDate must be a real date as YYYY-MM-DD', {
      field: 'firstDate',
      received: firstDate,
    });
  }
  if (!isRealDate(firstDate)) {
    return serviceError('invalid_input', `firstDate must be a date in ${MIN_DATE_YEAR} or later`, {
      field: 'firstDate',
      received: firstDate,
      details: { reason: 'date_too_early' },
    });
  }
  // Both YYYY-MM-DD, so they compare as days.
  if (firstDate < today) {
    return serviceError('invalid_input', 'firstDate must be today or later', {
      field: 'firstDate',
      received: firstDate,
      expected: `a date on or after ${today} (UTC)`,
      suggestion: 'Leave firstDate out to keep the dates as they are.',
      details: { reason: 'first_date_passed' },
    });
  }
  return null;
}

/**
 * A field as the copy gets it: the same ref, name, type, place and settings.
 * A list's choices are trimmed, and a blank or repeated one dropped, as a list
 * is stored now; a row saved before that rule could hold one, and the copy's
 * checks would refuse it.
 */
function copyOfField(field: SlotFieldDefinition): SlotFieldDefinition {
  if (field.config.fieldType !== 'enum') return field;
  return {
    ...field,
    config: { ...field.config, choices: sanitizeEnumChoices(field.config.choices) },
  };
}

/**
 * The original's settings as the copy gets them. Its language is the one the
 * original reads in (`copiedSignupLocale`): the language stored on it while
 * that has shipped to participants, else the instance's, else English, and
 * none while there is no choice of language, as for a new signup. Grouping
 * and the reminders' date field are kept while they name one of the copy's
 * fields, as the services keep them doing.
 */
function copiedSettings(
  stored: StoredSignupSettings,
  fields: SlotFieldDefinition[],
): StoredSignupSettings {
  const { locale, groupByFieldRefs, reminderFromFieldRef, ...rest } = stored;
  const refs = new Set(fields.map((f) => f.ref));
  const dateRefs = new Set(fields.filter((f) => f.fieldType === 'date').map((f) => f.ref));
  const copiedLocale = copiedSignupLocale(locale);
  return {
    ...rest,
    ...(groupByFieldRefs ? { groupByFieldRefs: groupByFieldRefs.filter((r) => refs.has(r)) } : {}),
    ...(reminderFromFieldRef !== undefined && dateRefs.has(reminderFromFieldRef)
      ? { reminderFromFieldRef }
      : {}),
    ...(copiedLocale === null ? {} : { locale: copiedLocale }),
  };
}
