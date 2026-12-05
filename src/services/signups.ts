import { and, asc, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import type { Db, Queryable, Tx } from '@/db/client';
import { activity, type ActivityEvent } from '@/db/schema/activity';
import { signups, type Signup as SignupRow } from '@/db/schema/signups';
import { slotFields } from '@/db/schema/slot-fields';
import type { Slot as SlotRow } from '@/db/schema/slots';
import { type CatalogLocale, SHIPPED, isShipped } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { localeOfSignup, newSignupLocale } from '@/i18n/locale';
import {
  activityActor,
  listActivityForSignup,
  recordActivities,
  recordActivity,
  recordActivityBestEffort,
} from '@/lib/activity';
import { serviceError, ServiceException, type ServiceError } from '@/lib/errors';
import { makeId } from '@/lib/ids';
import { log } from '@/lib/log';
import { parseInputSafe } from '@/lib/parse';
import type { PublishCheck } from '@/lib/publish-check';
import {
  requireOrganizer,
  requireOrganizerId,
  requireWorkspaceAccess,
  requireWorkspaceWrite,
  type Actor,
} from '@/lib/policy';
import { err, ok, type Result } from '@/lib/result';
import { chooseAnchorRef } from '@/lib/reminder-fields';
import { defaultTemplate, type SignupTemplate } from '@/lib/signup-templates';
import { slugBase, toSlug } from '@/lib/slug';
import {
  type SlotFieldDefinition,
  type SlotFieldInput,
  SlotFieldInputSchema,
} from '@/schemas/slot-fields';
import {
  type SignupSettings,
  type SignupStatus,
  type StoredSignupSettings,
  SIGNUP_INPUT_REASONS,
  SignupCreateInputSchema,
  SignupUpdateInputSchema,
  WORKSPACE_LIST_LIMIT,
} from '@/schemas/signups';
import { type SlotCreateInput, SlotCreateInputSchema } from '@/schemas/slots';
import { shownSignupStatus } from '@/lib/signup-closing';
import { listFieldsForSignup, rebuildSlotAt, validateSlotValues } from './slot-fields';
import { committedBySlot, howCommitmentsEnded, listCommitmentsForSignup } from './commitments';
import {
  getSignupRowForOrganizer,
  inWorkspace,
  lockOrganizersSignupsForWrite,
  lockSlotsForSignup,
  readLiveSignup,
  readOrganizersSignups,
  withSignupWriteLock,
} from './locks';
import { insertSlots, listSlotsForSignup } from './slots';

/**
 * Every group-by ref must name one of the signup's fields. The public page
 * resolves an unknown ref to no grouping without a word, and a field added
 * later under that ref would switch grouping on with nobody asking (#516).
 */
function checkGroupByRefs(
  refs: readonly string[],
  fields: readonly Pick<SlotFieldDefinition, 'ref'>[],
): Result<null, ServiceError> {
  const unknown = refs.find((ref) => !fields.some((f) => f.ref === ref));
  if (unknown === undefined) return ok(null);
  return err(
    serviceError('invalid_input', "groupByFieldRefs must name one of the signup's fields", {
      field: 'settings.groupByFieldRefs',
      received: unknown,
    }),
  );
}

/**
 * A signup's language must be one that has shipped to participants, since its
 * pages and emails follow it. Only a language the caller sends is checked: a
 * stored one can leave the list later, and the row must stay editable. It is
 * checked as sent, because the settings schema reads any value leniently.
 * `field` is where the caller's input holds it: `settings.locale` over REST,
 * `locale` in the AI assistant's `create_signup`, which checks it before
 * anything is charged or created.
 */
export function checkSignupLocale(
  sent: unknown,
  field = 'settings.locale',
): Result<CatalogLocale | undefined, ServiceError> {
  if (sent === undefined || isShipped('participant', sent)) return ok(sent);
  return err(unshippedSignupLocale(sent, { field, canLeaveOut: true }));
}

/**
 * The refusal for a language that hasn't shipped to participants, where a
 * signup's language or an organizer's own is stored. `canLeaveOut` is for the
 * one place a language is optional (`checkSignupLocale`), whose suggestion
 * says so.
 */
export function unshippedSignupLocale(
  received: unknown,
  { field = 'locale', canLeaveOut = false }: { field?: string; canLeaveOut?: boolean } = {},
): ServiceError {
  return serviceError('invalid_input', 'locale must be a language OpenSignup offers for signups', {
    field,
    received,
    suggestion: `${canLeaveOut ? 'leave it out, or ' : ''}use one of: ${SHIPPED.participant.join(', ')}`,
  });
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export interface SignupWithSlots extends SignupRow {
  slots: SlotRow[];
  fields: SlotFieldDefinition[];
}

/**
 * Create a draft signup, with the template's fields and slots, in one
 * transaction. Its language is the `settings.locale` in `rawInput` if the
 * caller sent one, refused unless it has shipped to participants, with source
 * `api` on `signup.created` (`copy` for a copy, `opts.copy`). Without one,
 * `opts.organizer`'s language for new signups (`newSignupLocale`, which
 * records the step that chose it), and without an organizer, none. Without
 * `opts.template` it starts from `defaultTemplate`, its columns named in the
 * language its participants will get (`localeOfSignup`).
 *
 * `opts.copy` is for `copySignup`: the signup the template was copied from,
 * and the days its dates moved, which `signup.created` records.
 *
 * `opts.redraftOf` is for Magic Compose's second try from a draft's banner:
 * the draft this one is to replace (`replaceDraft`), which `signup.created`
 * records only when it names a live signup this organizer made in this
 * workspace, so the row never holds an unchecked id from a request.
 */
export async function createSignup(
  db: Db,
  actor: Actor,
  workspaceId: string,
  rawInput: unknown,
  opts: {
    template?: SignupTemplate;
    organizer?: { locale: string | null };
    copy?: { from: string; shiftedDays: number };
    redraftOf?: string;
  } = {},
): Promise<Result<SignupRow, ServiceError>> {
  requireOrganizer(actor);
  requireWorkspaceWrite(actor, workspaceId);

  const input = parseInputSafe(SignupCreateInputSchema, rawInput, SIGNUP_INPUT_REASONS);
  if (!input.ok) return input;
  const sentLocale =
    isObject(rawInput) && isObject(rawInput.settings) ? rawInput.settings.locale : undefined;
  const chosen =
    sentLocale === undefined && opts.organizer ? newSignupLocale(opts.organizer) : null;
  const data = chosen
    ? { ...input.value, settings: { ...input.value.settings, locale: chosen.locale } }
    : input.value;

  // A language that hasn't shipped reads as the instance's here; it's
  // refused below, so its names never reach a row.
  const template =
    opts.template ??
    defaultTemplate(
      getServerTranslator(localeOfSignup(data.settings.locale), 'participant.defaults'),
    );

  const parsedFields: SlotFieldInput[] = [];
  const seenRefs = new Set<string>();
  for (const field of template.fields) {
    const parsed = SlotFieldInputSchema.safeParse(field);
    if (!parsed.success) {
      return err(
        serviceError('invalid_input', `template "${template.id}" has an invalid field`, {
          field: 'template',
          details: { templateId: template.id, error: parsed.error.flatten() },
        }),
      );
    }
    if (seenRefs.has(parsed.data.ref)) {
      return err(
        serviceError(
          'invalid_input',
          `template "${template.id}" has duplicate field ref "${parsed.data.ref}"`,
          {
            field: 'template',
            details: { templateId: template.id, ref: parsed.data.ref },
          },
        ),
      );
    }
    seenRefs.add(parsed.data.ref);
    parsedFields.push(parsed.data);
  }

  const parsedSlots: SlotCreateInput[] = [];
  for (const slot of template.slots) {
    const parsed = SlotCreateInputSchema.safeParse(slot);
    if (!parsed.success) {
      return err(
        serviceError('invalid_input', `template "${template.id}" has an invalid slot`, {
          field: 'template',
          details: { templateId: template.id, error: parsed.error.flatten() },
        }),
      );
    }
    parsedSlots.push(parsed.data);
  }

  // Templates may omit sortOrder; array position is the fallback.
  const fieldDefs: SlotFieldDefinition[] = parsedFields.map((f, index) => ({
    id: '',
    ref: f.ref,
    label: f.label,
    fieldType: f.fieldType,
    sortOrder: f.sortOrder ?? index,
    config: f.config,
  }));
  for (const slot of parsedSlots) {
    const v = validateSlotValues(fieldDefs, slot.values);
    if (!v.ok) return v;
    slot.values = v.value;
  }

  // Every signup with a date field names the one that gives its slots their
  // instant. An explicit choice must be one of the template's date fields;
  // with none made, the first one is taken — so reminders, calendar links and
  // date ordering work from the moment a signup exists.
  const anchor = chooseAnchorRef(data.settings.reminderFromFieldRef, undefined, fieldDefs);
  if (!anchor.ok) return anchor;
  const grouping = checkGroupByRefs(data.settings.groupByFieldRefs, fieldDefs);
  if (!grouping.ok) return grouping;
  const locale = checkSignupLocale(sentLocale);
  if (!locale.ok) return locale;
  const settings: SignupSettings =
    anchor.value === null
      ? data.settings
      : { ...data.settings, reminderFromFieldRef: anchor.value };

  const redraftOf =
    opts.redraftOf === undefined
      ? undefined
      : await organizersLiveSignupId(db, actor.id, workspaceId, opts.redraftOf);

  const id = makeId('sig');
  const slug = await pickAvailableSlug(db, data.title);

  const row = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(signups)
      .values({
        id,
        workspaceId,
        organizerId: actor.id,
        slug,
        title: data.title,
        description: data.description,
        tags: data.tags,
        settings,
        closesAt: data.closesAt ? new Date(data.closesAt) : null,
        status: 'draft',
      })
      .returning();
    if (!inserted) throw new Error('insert failed');

    if (fieldDefs.length > 0) {
      await tx.insert(slotFields).values(
        fieldDefs.map((field) => ({
          ...field,
          id: makeId('fld'),
          signupId: inserted.id,
          workspaceId,
        })),
      );
    }

    // Nobody else can see the signup yet, so it has no refs to clash with.
    await insertSlots(tx, {
      signupId: inserted.id,
      workspaceId,
      settings,
      fields: fieldDefs,
      takenRefs: new Set(),
      rows: parsedSlots.map((slot, index) => ({
        values: slot.values,
        capacity: slot.capacity,
        sortOrder: slot.sortOrder ?? index,
      })),
    });

    await recordActivity(tx, {
      signupId: inserted.id,
      workspaceId,
      actor: activityActor(actor),
      eventType: 'signup.created',
      payload: {
        templateId: template.id,
        fieldsAdded: template.fields.length,
        slotsAdded: template.slots.length,
        ...(opts.copy ? { copiedFrom: opts.copy.from, shiftedDays: opts.copy.shiftedDays } : {}),
        ...(redraftOf ? { redraftOf } : {}),
        ...(settings.locale === undefined
          ? {}
          : {
              locale: settings.locale,
              localeSource: chosen?.source ?? (opts.copy ? 'copy' : 'api'),
            }),
      },
    });
    return inserted;
  });

  return ok(row);
}

/**
 * `signupId` when it names a live signup `organizerId` made in `workspaceId`,
 * else undefined. Callers pass a workspace they've judged the actor against.
 */
async function organizersLiveSignupId(
  db: Queryable,
  organizerId: string,
  workspaceId: string,
  signupId: string,
): Promise<string | undefined> {
  const [row] = await db
    .select({ id: signups.id })
    .from(signups)
    .where(
      and(
        eq(signups.id, signupId),
        inWorkspace(signups.workspaceId, workspaceId),
        eq(signups.organizerId, organizerId),
        isNull(signups.deletedAt),
      ),
    )
    .limit(1);
  return row?.id;
}

export async function getSignupForOrganizer(
  db: Db,
  actor: Actor,
  signupId: string,
  opts: { includeFilled?: boolean } = {},
): Promise<Result<SignupWithSlots & { committedBySlot?: Record<string, number> }, ServiceError>> {
  const loaded = await getSignupRowForOrganizer(db, actor, signupId);
  if (!loaded.ok) return loaded;
  const row = loaded.value;
  const [signupSlots, fields, filled] = await Promise.all([
    listSlotsForSignup(db, signupId),
    listFieldsForSignup(db, signupId),
    opts.includeFilled ? committedBySlot(db, signupId) : Promise.resolve(undefined),
  ]);
  return ok(
    filled
      ? { ...row, slots: signupSlots, fields, committedBySlot: filled }
      : { ...row, slots: signupSlots, fields },
  );
}

/**
 * What the responses CSV holds: the signup with its fields and slots, its
 * sign-ups, and how each cancelled one ended. The guard runs first, then the
 * four reads go out together, so it costs the same two rounds as
 * `getSignupForOrganizer` with no third.
 */
export async function getResponsesForOrganizer(db: Db, actor: Actor, signupId: string) {
  const loaded = await getSignupRowForOrganizer(db, actor, signupId);
  if (!loaded.ok) return loaded;
  const row = loaded.value;
  const [fields, slots, commitments, ended] = await Promise.all([
    listFieldsForSignup(db, signupId),
    listSlotsForSignup(db, signupId),
    listCommitmentsForSignup(db, signupId),
    howCommitmentsEnded(db, row),
  ]);
  return ok({ signup: row, fields, slots, commitments, ended });
}

/** The signup's activity log, newest first, at most `limit` rows. */
export async function listActivity(
  db: Db,
  actor: Actor,
  signupId: string,
  limit: number,
): Promise<Result<Awaited<ReturnType<typeof listActivityForSignup>>, ServiceError>> {
  const loaded = await getSignupRowForOrganizer(db, actor, signupId);
  if (!loaded.ok) return loaded;
  return ok(await listActivityForSignup(db, signupId, limit));
}

/**
 * `settings` is sparse: the keys sent are merged over the row's current
 * settings, a `null` value clears its key, and every key not sent is left as
 * it is. Every caller sends only what it changes (the MCP tool what the model
 * passed, the Build tab the one control the organizer used), so a setting
 * changed since, in another tab or by an AI assistant, survives. Replacing the
 * column with the copy the Build tab took when it opened undid those changes
 * (#314).
 */
export async function updateSignup(
  db: Db,
  actor: Actor,
  signupId: string,
  rawInput: unknown,
): Promise<Result<SignupRow, ServiceError>> {
  // Everything below reads the row as read under the lock, because a sparse
  // settings update is a read-modify-write of one jsonb column. Merging from a
  // snapshot taken outside the transaction let two concurrent updates start
  // from the same settings and the second write drop the first one's key,
  // which is the one thing "only the settings you pass change" promises.
  return withSignupWriteLock(db, actor, signupId, async (tx, row) => {
    const prevSettings = row.settings;
    // Only a group-by or language the caller sent is checked: a row saved with
    // a stale ref, or a language that has since left the list, must not make
    // every unrelated settings save fail.
    const sent: Record<string, unknown> =
      isObject(rawInput) && isObject(rawInput.settings) ? rawInput.settings : {};
    const sentGroupBy = sent.groupByFieldRefs != null;
    const sentLocale = sent.locale != null;
    if (isObject(rawInput) && isObject(rawInput.settings)) {
      // The anchor stays out of the merge, so below it is only ever what the
      // caller sent.
      const { reminderFromFieldRef: _anchor, ...kept } = prevSettings;
      const merged: Record<string, unknown> = { ...kept, ...rawInput.settings };
      for (const key of Object.keys(merged)) if (merged[key] === null) delete merged[key];
      rawInput = { ...rawInput, settings: merged };
    }

    const input = parseInputSafe(SignupUpdateInputSchema, rawInput, SIGNUP_INPUT_REASONS);
    if (!input.ok) return input;
    const data = input.value;

    // reminderFromFieldRef names the date field every slot takes its instant
    // from, and must keep doing so for as long as the signup has one, so
    // leaving it out (or sending null) keeps the current anchor rather than
    // clearing it, and a value naming anything else is refused. Only the field
    // services move it otherwise (when its field is deleted or retyped); a
    // stale client must not be able to strand every slot_at on a column that
    // is gone.
    let mergedSettings: StoredSignupSettings = prevSettings;
    let fields: SlotFieldDefinition[] = [];
    if (data.settings !== undefined) {
      fields = await listFieldsForSignup(tx, signupId);
      const anchor = chooseAnchorRef(
        data.settings.reminderFromFieldRef,
        prevSettings.reminderFromFieldRef,
        fields,
      );
      if (!anchor.ok) return anchor;
      if (sentGroupBy) {
        const grouping = checkGroupByRefs(data.settings.groupByFieldRefs, fields);
        if (!grouping.ok) return grouping;
      }
      if (sentLocale) {
        const locale = checkSignupLocale(sent.locale);
        if (!locale.ok) return locale;
      }
      mergedSettings =
        anchor.value === null
          ? data.settings
          : { ...data.settings, reminderFromFieldRef: anchor.value };
    }
    const reminderRefChanged =
      data.settings !== undefined &&
      mergedSettings.reminderFromFieldRef !== prevSettings.reminderFromFieldRef;
    // A draft's web address follows its title, so a fixed typo doesn't stay
    // in the link (#252). Nobody can open a draft's link yet, so nothing that
    // was shared breaks; once published, the address never changes. Only a
    // change to the words counts: case and punctuation give the same slug.
    const slug =
      data.title !== undefined &&
      row.status === 'draft' &&
      slugBase(row.slug) !== toSlug(data.title)
        ? await pickAvailableSlug(tx, data.title)
        : undefined;

    const [updated] = await tx
      .update(signups)
      .set({
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(slug !== undefined ? { slug } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.tags !== undefined ? { tags: data.tags } : {}),
        ...(data.closesAt !== undefined
          ? { closesAt: data.closesAt ? new Date(data.closesAt) : null }
          : {}),
        ...(data.settings !== undefined ? { settings: mergedSettings } : {}),
        updatedAt: new Date(),
      })
      .where(eq(signups.id, signupId))
      .returning();
    if (!updated) throw new Error('update returned nothing');

    if (reminderRefChanged) {
      await rebuildSlotAt(tx, signupId, row.workspaceId, mergedSettings, fields);
    }

    await recordActivity(tx, {
      signupId,
      workspaceId: row.workspaceId,
      actor: activityActor(actor),
      eventType: 'signup.updated',
      payload: { changed: slug !== undefined ? [...Object.keys(data), 'slug'] : Object.keys(data) },
    });
    return ok(updated);
  });
}

/**
 * The workspaces `actor` may change signups in: each one they belong to that
 * `requireWorkspaceWrite` clears them for, so not one where they only view.
 */
function writableWorkspaceIds(actor: Actor): string[] {
  requireOrganizer(actor);
  return actor.workspaceIds.filter((workspaceId) => {
    try {
      requireWorkspaceWrite(actor, workspaceId);
      return true;
    } catch (e) {
      if (e instanceof ServiceException) return false;
      throw e;
    }
  });
}

/**
 * "Your open signups", as `setOpenSignupsLocale` takes them: the ones the
 * acting organizer made, never another member's in a shared workspace; open,
 * so people can sign up now (not a draft, a closed or an archived one); not
 * deleted; and in a workspace they may change.
 */
function ownOpenSignups(actor: Actor) {
  const organizerId = requireOrganizerId(actor);
  return { organizerId, workspaceIds: writableWorkspaceIds(actor), status: 'open' as const };
}

/**
 * Those of `rows` whose participants get another language than `locale`, as
 * `localeOfSignup` reads it.
 */
function notIn<T extends { settings: StoredSignupSettings }>(
  rows: readonly T[],
  locale: CatalogLocale,
): T[] {
  return rows.filter((row) => localeOfSignup(row.settings.locale) !== locale);
}

/**
 * The acting organizer's open signups, as `setOpenSignupsLocale` takes them:
 * how many there are (`open`), and the ids of those it would change to
 * `locale` (`toSwitch`, none when every one is in it already). So a page can
 * offer the change, with its count, only when there's something to change,
 * and say afterwards how many use the language, from what's stored. One read,
 * without a lock: what changes is decided again, under one, when the change
 * is made.
 */
export async function openSignupsToSwitch(
  db: Queryable,
  actor: Actor,
  locale: CatalogLocale,
): Promise<Result<{ open: number; toSwitch: string[] }, ServiceError>> {
  const which = ownOpenSignups(actor);
  if (which.workspaceIds.length === 0) return ok({ open: 0, toSwitch: [] });
  const rows = await readOrganizersSignups(db, which);
  return ok({ open: rows.length, toSwitch: notIn(rows, locale).map((row) => row.id) });
}

/**
 * Puts the acting organizer's open signups in `locale` (#639): account
 * Settings' "Switch them to Svenska". Which signups count is
 * `ownOpenSignups`'s to say. One whose participants already get `locale`
 * (`localeOfSignup`) is left as it is, as is one with no language of its own
 * that reads as `locale` through the instance's. One whose language was chosen
 * on its Settings tab changes like the rest: the row can't tell a choice from
 * the language it started in (#627 stores the organizer's on each new
 * signup), and the button counts all of them.
 *
 * `locale` must have shipped to participants, as for `updateSignup`; anything
 * else is `invalid_input` on `locale` and changes nothing. The signups are
 * locked and changed in one transaction, in one update however many there
 * are, and each gets the `signup.updated` row a save on its Settings tab
 * writes. Returns the language and the ids of the signups it changed.
 */
export async function setOpenSignupsLocale(
  db: Db,
  actor: Actor,
  locale: unknown,
): Promise<Result<{ locale: CatalogLocale; signupIds: string[] }, ServiceError>> {
  const which = ownOpenSignups(actor);
  if (!isShipped('participant', locale)) return err(unshippedSignupLocale(locale));
  if (which.workspaceIds.length === 0) return ok({ locale, signupIds: [] });

  return db.transaction(async (tx) => {
    const changing = notIn(await lockOrganizersSignupsForWrite(tx, which), locale);
    const signupIds = changing.map((row) => row.id);
    if (signupIds.length === 0) return ok({ locale, signupIds });

    await tx
      .update(signups)
      .set({
        settings: sql`${signups.settings} || jsonb_build_object('locale', ${locale}::text)`,
        updatedAt: new Date(),
      })
      .where(and(inArray(signups.id, signupIds), inArray(signups.workspaceId, which.workspaceIds)));
    const by = activityActor(actor);
    await recordActivities(
      tx,
      changing.map((row) => ({
        signupId: row.id,
        workspaceId: row.workspaceId,
        actor: by,
        eventType: 'signup.updated' as const,
        payload: { changed: ['settings'] },
      })),
    );
    return ok({ locale, signupIds });
  });
}

export async function publishSignup(
  db: Db,
  actor: Actor,
  signupId: string,
): Promise<Result<SignupRow, ServiceError>> {
  return transitionStatus(db, actor, signupId, 'draft', 'open', 'signup.published');
}

/**
 * What a refused publish records, by the field its conflict names: no slots
 * yet, or a signup that stopped being a draft since the page loaded (closed
 * or archived in another tab). Null for anything else, including a signup
 * that is already open: a second click, or a retry after a publish that
 * worked, is not a publish anyone was refused.
 */
function publishRefusal(error: ServiceError): Record<string, unknown> | null {
  if (error.code !== 'conflict') return null;
  if (error.field === 'slots') return { code: error.code, reason: 'no_slots' };
  if (error.field === 'status' && error.received !== 'open') {
    return { code: error.code, reason: 'not_draft', status: error.received };
  }
  return null;
}

/**
 * Telemetry for a publish the service turned down. Written after the
 * transaction, best effort, since it describes no change. A viewer's refusal
 * is thrown by the policy guard before this point and is not recorded.
 */
async function recordPublishRefused(
  db: Db,
  actor: Actor,
  signupId: string,
  workspaceId: string | null,
  error: ServiceError,
): Promise<void> {
  const payload = publishRefusal(error);
  if (!payload) return;
  await recordActivityBestEffort(db, {
    signupId,
    workspaceId,
    actor: activityActor(actor),
    eventType: 'signup.publish_refused',
    payload,
  });
}

/**
 * Telemetry for what Publish's check stopped. The publish action runs the
 * check before the service, which then never sees those refusals, so this
 * writes the row `recordPublishRefused` would have, in the same shape as the
 * service's refusals (`{ code: 'conflict', reason }`, where `reason` is the
 * check's kind, and `no_slots` reads exactly as before). Best effort,
 * outside any transaction, as it describes no change; the signup is read and
 * the write guard run first.
 */
export async function recordPublishCheck(
  db: Db,
  actor: Actor,
  signupId: string,
  check: PublishCheck,
): Promise<Result<null, ServiceError>> {
  let found: SignupRow | undefined;
  try {
    found = await readLiveSignup(db, signupId);
  } catch (e) {
    // The publish it describes shows its check all the same.
    log.warn({ err: e, signupId }, 'recordPublishCheck: reading the signup failed');
    return ok(null);
  }
  if (!found) return err(serviceError('not_found', 'signup not found'));
  requireWorkspaceWrite(actor, found.workspaceId);
  await recordActivityBestEffort(db, {
    signupId,
    workspaceId: found.workspaceId,
    actor: activityActor(actor),
    eventType: 'signup.publish_refused',
    payload: { code: 'conflict', reason: check.kind },
  });
  return ok(null);
}

export async function closeSignup(
  db: Db,
  actor: Actor,
  signupId: string,
): Promise<Result<SignupRow, ServiceError>> {
  return transitionStatus(db, actor, signupId, 'open', 'closed', 'signup.closed');
}

/**
 * Takes sign-ups again on a closed signup, at the same link. Everyone already
 * signed up keeps their spot, and the first publish's `opensAt` stays. Only a
 * signup that shows as closed reopens: a closed one, or an open one whose
 * closing time has passed (its activity row then says `from: 'open'`). A draft
 * is published, and an archived one stays put away. A closing time that has
 * passed is removed (see `transitionStatus`), and one still to come is kept.
 */
export async function reopenSignup(
  db: Db,
  actor: Actor,
  signupId: string,
): Promise<Result<SignupRow, ServiceError>> {
  return transitionStatus(db, actor, signupId, 'closed', 'open', 'signup.reopened');
}

export async function archiveSignup(
  db: Db,
  actor: Actor,
  signupId: string,
): Promise<Result<SignupRow, ServiceError>> {
  return transitionStatus(db, actor, signupId, null, 'archived', 'signup.archived');
}

export async function deleteSignup(
  db: Db,
  actor: Actor,
  signupId: string,
): Promise<Result<SignupRow, ServiceError>> {
  const existing = await db.select().from(signups).where(eq(signups.id, signupId)).limit(1);
  const row = existing[0];
  if (!row) return err(serviceError('not_found', 'signup not found'));
  // Policy check runs before the idempotency branch so a foreign-workspace
  // caller still gets ServiceException even if the row is already deleted.
  requireWorkspaceWrite(actor, row.workspaceId);

  if (row.deletedAt) return ok(row);

  const updated = await db.transaction(async (tx) => {
    const next = await softDeleteSignup(tx, actor, row);
    if (next) return next;
    // Another concurrent call deleted it first, and wrote the one activity row.
    const [existing] = await tx.select().from(signups).where(eq(signups.id, signupId)).limit(1);
    if (!existing) throw new Error('signup vanished mid-delete');
    return existing;
  });

  return ok(updated);
}

/**
 * The write a delete makes: `deleted_at` and `updated_at`, and `signup.deleted`
 * (`status` as it was, plus `payload`) in the same transaction. Conditional, so
 * of two deletes that overlap only the one that wins records the row: undefined
 * when the signup was already deleted. Shared by `deleteSignup` and
 * `replaceDraft`.
 */
async function softDeleteSignup(
  tx: Tx,
  actor: Actor,
  row: SignupRow,
  payload: Record<string, unknown> = {},
): Promise<SignupRow | undefined> {
  const now = new Date();
  const [next] = await tx
    .update(signups)
    .set({ deletedAt: now, updatedAt: now })
    .where(
      and(
        eq(signups.id, row.id),
        inWorkspace(signups.workspaceId, row.workspaceId),
        isNull(signups.deletedAt),
      ),
    )
    .returning();
  if (!next) return undefined;
  await recordActivity(tx, {
    signupId: row.id,
    workspaceId: row.workspaceId,
    actor: activityActor(actor),
    eventType: 'signup.deleted',
    payload: { status: row.status, ...payload },
  });
  return next;
}

/**
 * The activity rows that leave a draft as Magic Compose made it: the row that
 * made it, and the ones for looking at it, copying or sharing its link, and a
 * publish that was refused. Every service that changes a signup's title,
 * description, settings, fields or slots writes its own row (`signup.updated`,
 * `field.*`, `slot.*`) in the same transaction as the change, so any row not
 * on this list counts as a change, an event type added later included: that
 * keeps a draft rather than deleting it. `signup.updated` is written for any
 * save that sent a key, so a save that changed nothing counts too.
 */
export const DRAFT_UNCHANGED_BY = [
  'signup.created',
  'signup.viewed',
  'signup.previewed',
  'signup.editor_opened',
  'signup.link_copied',
  'signup.link_shared',
  'signup.publish_refused',
] as const satisfies readonly ActivityEvent[];

/**
 * What `replaceDraft` did with the draft it was asked to replace: deleted it,
 * kept it only because it had been changed since it was made, or kept it for
 * another reason (no longer a draft, someone else's, another workspace's, or
 * not made by Magic Compose).
 */
export type ReplaceDraftOutcome = 'deleted' | 'kept_changed' | 'kept';

/**
 * Magic Compose's second try from a draft's banner: once the new draft
 * (`replacedBy`) is saved, the one it came from (`replaced`) is deleted, as
 * Delete signup deletes it, with `replacedBy` on its `signup.deleted` row. Only
 * when it's still a draft, this organizer made it in the new draft's
 * workspace, Magic Compose made it (its `signup.created` says so), and nobody
 * has changed it since (`DRAFT_UNCHANGED_BY`). Under the signup lock and then
 * its slots', as a publish takes them, so a slot delete already holding a slot
 * finishes first and its row is seen. A deleted draft is not found, and a
 * viewer is refused by the policy guard.
 */
export async function replaceDraft(
  db: Db,
  actor: Actor,
  { replaced, replacedBy }: { replaced: string; replacedBy: string },
): Promise<Result<ReplaceDraftOutcome, ServiceError>> {
  const organizerId = requireOrganizerId(actor);
  return withSignupWriteLock(db, actor, replaced, async (tx, row) => {
    await lockSlotsForSignup(tx, row.id, row.workspaceId);
    if (row.status !== 'draft' || row.organizerId !== organizerId) return ok('kept');
    if (row.workspaceId === null) return ok('kept');
    const newer = await organizersLiveSignupId(tx, organizerId, row.workspaceId, replacedBy);
    if (!newer || newer === row.id) return ok('kept');

    const forSignup = and(
      eq(activity.signupId, row.id),
      inWorkspace(activity.workspaceId, row.workspaceId),
    );
    const [created] = await tx
      .select({ templateId: sql<string | null>`${activity.payload}->>'templateId'` })
      .from(activity)
      .where(and(forSignup, eq(activity.eventType, 'signup.created')))
      .limit(1);
    if (created?.templateId !== 'magic-compose') return ok('kept');

    const [changed] = await tx
      .select({ id: activity.id })
      .from(activity)
      .where(and(forSignup, notInArray(activity.eventType, [...DRAFT_UNCHANGED_BY])))
      .limit(1);
    if (changed) return ok('kept_changed');

    const deleted = await softDeleteSignup(tx, actor, row, { replacedBy: newer });
    return ok(deleted ? 'deleted' : 'kept');
  });
}

async function transitionStatus(
  db: Db,
  actor: Actor,
  signupId: string,
  from: SignupStatus | null,
  to: SignupStatus,
  eventType: 'signup.published' | 'signup.closed' | 'signup.reopened' | 'signup.archived',
): Promise<Result<SignupRow, ServiceError>> {
  // Set under the lock, for the telemetry of a refused publish afterwards.
  let workspaceId: string | null = null;
  // The status check, the slot count and the write all happen under the
  // signup lock. Checked on an unlocked read, two transitions that overlapped
  // both passed and both wrote: an archive racing a publish left the signup
  // open, and two closes logged two `signup.closed` rows. Now the second one
  // sees the status the first left, and gets the conflict it would have got
  // had they run one after the other.
  const result = await withSignupWriteLock(db, actor, signupId, async (tx, row) => {
    workspaceId = row.workspaceId;
    const now = new Date();
    // A reopen goes by the status the signup shows (`shownSignupStatus`): an
    // open signup whose closing time has passed takes no sign-ups and shows
    // as closed, so it reopens like a closed one.
    const status =
      eventType === 'signup.reopened' ? shownSignupStatus(row, now.getTime()) : row.status;
    if (from !== null && status !== from) {
      const verb = eventType === 'signup.reopened' ? 'reopen' : to;
      return err(
        serviceError('conflict', `cannot ${verb} a signup that is ${row.status}`, {
          field: 'status',
          received: row.status,
          expected: from,
          suggestion: `call the correct transition for status=${row.status}`,
          details: { reason: 'status_changed' },
        }),
      );
    }

    if (to === 'open') {
      // Counted by locking the rows, not with count(*): `deleteSlot` holds its
      // slot row without the signup lock, so only the slot locks make a delete
      // of the last slot finish first (and its row drop out of this list) or
      // wait until the publish has committed.
      const slotRows = await lockSlotsForSignup(tx, signupId, row.workspaceId);
      if (slotRows.length < 1) {
        const [verb, doing] =
          eventType === 'signup.reopened' ? ['reopen', 'reopening'] : ['publish', 'publishing'];
        return err(
          serviceError('conflict', `${verb} requires at least one slot`, {
            field: 'slots',
            suggestion: `add a slot before ${doing}`,
            details: { reason: 'no_slots' },
          }),
        );
      }
    }

    // A publish or a reopen takes sign-ups straight away, so a closing time
    // that has passed goes: kept, it would refuse everyone from the start
    // (`signupShutReason`), and the web app has no way to change it. At now as
    // well as before it, since a millisecond later it would have passed. The
    // activity row keeps the time, as nothing else records it.
    const clearedClosesAt =
      (eventType === 'signup.published' || eventType === 'signup.reopened') &&
      row.closesAt &&
      row.closesAt.getTime() <= now.getTime()
        ? row.closesAt
        : null;
    const [next] = await tx
      .update(signups)
      .set({
        status: to,
        opensAt: to === 'open' && !row.opensAt ? now : row.opensAt,
        ...(clearedClosesAt ? { closesAt: null } : {}),
        updatedAt: now,
      })
      .where(eq(signups.id, signupId))
      .returning();
    if (!next) return err(serviceError('not_found', 'signup not found'));

    await recordActivity(tx, {
      signupId,
      workspaceId: row.workspaceId,
      actor: activityActor(actor),
      eventType,
      payload: {
        from: row.status,
        to,
        ...(clearedClosesAt ? { clearedClosesAt: clearedClosesAt.toISOString() } : {}),
      },
    });
    return ok(next);
  });
  if (!result.ok && eventType === 'signup.published') {
    await recordPublishRefused(db, actor, signupId, workspaceId, result.error);
  }
  return result;
}

/** A workspace's live signups, optionally only those of one status. */
function workspaceSignupsWhere(workspaceId: string, filter: { status?: SignupStatus }) {
  return and(
    eq(signups.workspaceId, workspaceId),
    filter.status ? eq(signups.status, filter.status) : undefined,
    isNull(signups.deletedAt),
  );
}

export async function listSignupsForWorkspace(
  db: Db,
  actor: Actor,
  workspaceId: string,
  filter: { status?: SignupStatus } = {},
): Promise<Result<SignupRow[], ServiceError>> {
  requireWorkspaceAccess(actor, workspaceId);
  const rows = await db
    .select()
    .from(signups)
    .where(workspaceSignupsWhere(workspaceId, filter))
    .orderBy(desc(signups.createdAt))
    .limit(WORKSPACE_LIST_LIMIT);
  return ok(rows);
}

const signupSummaryColumns = {
  id: signups.id,
  slug: signups.slug,
  title: signups.title,
  status: signups.status,
  closesAt: signups.closesAt,
  createdAt: signups.createdAt,
  updatedAt: signups.updatedAt,
};

/**
 * The summary columns and, of the settings, only `locale`, as stored, so Your
 * signups can mark each title with its signup's language (`localeOfSignup`)
 * in the same statement.
 */
const signupSummaryPageColumns = {
  ...signupSummaryColumns,
  locale: sql<string | null>`${signups.settings}->>'locale'`,
};

/** A signup as a list shows it: no description, settings or tags. */
export type SignupSummary = Pick<
  SignupRow,
  'id' | 'slug' | 'title' | 'status' | 'closesAt' | 'createdAt' | 'updatedAt'
>;

/**
 * The same rows as listSignupsForWorkspace, reading only the columns a list
 * shows, so up to WORKSPACE_LIST_LIMIT long descriptions aren't read from Postgres and thrown
 * away.
 */
export async function listSignupSummariesForWorkspace(
  db: Db,
  actor: Actor,
  workspaceId: string,
  filter: { status?: SignupStatus } = {},
): Promise<Result<SignupSummary[], ServiceError>> {
  requireWorkspaceAccess(actor, workspaceId);
  const rows = await db
    .select(signupSummaryColumns)
    .from(signups)
    .where(workspaceSignupsWhere(workspaceId, filter))
    .orderBy(desc(signups.createdAt))
    .limit(WORKSPACE_LIST_LIMIT);
  return ok(rows);
}

/** One page of a workspace's signups, newest first, and where it sits in the list. */
export type SignupSummaryPage = {
  rows: (SignupSummary & { locale: string | null })[];
  /** How many live signups come before this page, so its first row is number offset + 1. */
  offset: number;
  /** The id to pass as `before` for the next, older page; null on the last page. */
  nextBefore: string | null;
  /** The id to pass as `after` for the previous, newer page; null on the first page. */
  prevAfter: string | null;
};

/**
 * A page of up to WORKSPACE_LIST_LIMIT live signups, ordered by
 * (created_at, id) descending, so signups sharing a created_at keep one order
 * across page boundaries. `before` is the id of the last row of a newer page,
 * and the page starts just after that row; `after` is the id of the first row
 * of an older page, and the page ends just before it. A cursor's place is
 * looked up in Postgres rather than carried in the URL, because created_at
 * holds microseconds and a JavaScript Date keeps only milliseconds. A cursor
 * that names no signup in this workspace matches nothing, so the caller falls
 * back to the first page.
 *
 * The first page reads one row more than it shows to learn whether an older
 * page follows. A page from a cursor runs one more query, counting the
 * signups either side of it, which gives its offset and both links.
 */
export async function listSignupSummaryPageForWorkspace(
  db: Db,
  actor: Actor,
  workspaceId: string,
  opts: { before?: string; after?: string } = {},
): Promise<Result<SignupSummaryPage, ServiceError>> {
  requireWorkspaceAccess(actor, workspaceId);
  const key = sql`(${signups.createdAt}, ${signups.id})`;
  const placeOf = (id: string) => sql`(
    select c.created_at, c.id from signups c
    where c.id = ${id} and c.workspace_id = ${workspaceId}
  )`;
  const live = workspaceSignupsWhere(workspaceId, {});

  if (!opts.before && !opts.after) {
    const rows = await db
      .select(signupSummaryPageColumns)
      .from(signups)
      .where(live)
      .orderBy(desc(signups.createdAt), desc(signups.id))
      .limit(WORKSPACE_LIST_LIMIT + 1);
    const more = rows.length > WORKSPACE_LIST_LIMIT;
    const page = more ? rows.slice(0, WORKSPACE_LIST_LIMIT) : rows;
    return ok({
      rows: page,
      offset: 0,
      nextBefore: more ? (page.at(-1)?.id ?? null) : null,
      prevAfter: null,
    });
  }

  const rows = opts.before
    ? await db
        .select(signupSummaryPageColumns)
        .from(signups)
        .where(and(live, sql`${key} < ${placeOf(opts.before)}`))
        .orderBy(desc(signups.createdAt), desc(signups.id))
        .limit(WORKSPACE_LIST_LIMIT)
    : (
        await db
          .select(signupSummaryPageColumns)
          .from(signups)
          .where(and(live, sql`${key} > ${placeOf(opts.after ?? '')}`))
          .orderBy(asc(signups.createdAt), asc(signups.id))
          .limit(WORKSPACE_LIST_LIMIT)
      ).reverse();
  const first = rows[0];
  const last = rows.at(-1);
  if (!first || !last) return ok({ rows, offset: 0, nextBefore: null, prevAfter: null });

  const [around] = await db
    .select({
      newer: sql<number>`count(*) filter (where ${key} > ${placeOf(first.id)})`.mapWith(Number),
      older: sql<number>`count(*) filter (where ${key} < ${placeOf(last.id)})`.mapWith(Number),
    })
    .from(signups)
    .where(live);
  const newer = around?.newer ?? 0;
  const older = around?.older ?? 0;
  return ok({
    rows,
    offset: newer,
    nextBefore: older > 0 ? last.id : null,
    prevAfter: newer > 0 ? first.id : null,
  });
}

/** How many live signups the workspace has, archived ones included, uncapped. */
export async function countSignupsForWorkspace(
  db: Db,
  actor: Actor,
  workspaceId: string,
): Promise<Result<number, ServiceError>> {
  requireWorkspaceAccess(actor, workspaceId);
  const total = await db.$count(signups, workspaceSignupsWhere(workspaceId, {}));
  return ok(total);
}

/**
 * The signup at `slug` as stored, or null when no live signup has that slug.
 * One statement. It skips a deleted signup but returns a draft or an archived
 * one, so a page can say which it is. No policy guard, like `getPublicSignup`:
 * anyone with the link may ask. So the whole row, server-only columns and
 * all, is for server code to decide with; what a visitor gets goes through
 * `getPublicSignup` (and `toPublicSignup` for the API).
 */
export async function getSignupRowBySlug(db: Queryable, slug: string): Promise<SignupRow | null> {
  const [row] = await db
    .select()
    .from(signups)
    .where(and(eq(signups.slug, slug), isNull(signups.deletedAt)))
    .limit(1);
  return row ?? null;
}

/**
 * The signup a public page shows, with its slots, fields and spots taken. A
 * draft, an archived signup and one that's deleted or never existed are all
 * `not_found`; the first two carry `received`, so the page can say which.
 * Takes the slug, or what `getSignupRowBySlug` already returned for it (null
 * for none), so a request that has read the row doesn't read it again.
 */
export async function getPublicSignup(
  db: Db,
  slugOrRow: string | SignupRow | null,
): Promise<Result<SignupWithSlots & { committedBySlot: Record<string, number> }, ServiceError>> {
  const row = typeof slugOrRow === 'string' ? await getSignupRowBySlug(db, slugOrRow) : slugOrRow;
  // Checked again for a row read some other way.
  if (!row || row.deletedAt) return err(serviceError('not_found', 'signup not found'));
  if (row.status === 'draft') {
    return err(serviceError('not_found', 'signup not yet published', { received: 'draft' }));
  }
  if (row.status === 'archived') {
    return err(
      serviceError('not_found', 'signup is no longer available', { received: 'archived' }),
    );
  }

  const [signupSlots, fields, committedBySlotMap] = await Promise.all([
    listSlotsForSignup(db, row.id),
    listFieldsForSignup(db, row.id),
    committedBySlot(db, row.id),
  ]);
  return ok({ ...row, slots: signupSlots, fields, committedBySlot: committedBySlotMap });
}

/**
 * The id of the live draft at `slug`, for a member of its workspace (any
 * role), so a draft's public link can tell its own organizer it's theirs and
 * link to it. A published, archived, deleted or missing signup is not_found;
 * someone outside the workspace gets the guard's `forbidden`. Kept apart from
 * `getPublicSignup`, whose error the public API hands back unchanged, so the
 * id never reaches a visitor.
 */
export async function findDraftForOrganizer(
  db: Db,
  actor: Actor,
  slug: string,
): Promise<Result<{ id: string }, ServiceError>> {
  requireOrganizer(actor);
  const found = await db
    .select({ id: signups.id, workspaceId: signups.workspaceId })
    .from(signups)
    .where(and(eq(signups.slug, slug), eq(signups.status, 'draft'), isNull(signups.deletedAt)))
    .limit(1);
  const row = found[0];
  if (!row) return err(serviceError('not_found', 'draft not found'));
  requireWorkspaceAccess(actor, row.workspaceId);
  return ok({ id: row.id });
}

async function pickAvailableSlug(db: Queryable, title: string): Promise<string> {
  for (let i = 0; i < 6; i++) {
    const candidate = toSlug(title, { suffix: true });
    // Deleted signups included: the unique index on slug covers them, so
    // skipping them here would turn a clash into a failed insert.
    const collision = await db
      .select({ id: signups.id })
      .from(signups)
      .where(eq(signups.slug, candidate))
      .limit(1);
    if (collision.length === 0) return candidate;
  }
  throw new ServiceException(serviceError('internal', 'could not generate unique slug'));
}
