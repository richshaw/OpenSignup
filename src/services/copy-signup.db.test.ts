import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, asc, eq, sql } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { commitments } from '@/db/schema/commitments';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { rateLimits } from '@/db/schema/rate-limits';
import { signups } from '@/db/schema/signups';
import { slotFields } from '@/db/schema/slot-fields';
import { slots } from '@/db/schema/slots';
import { workspaces } from '@/db/schema/workspaces';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { ship, shipOnlyEnglish } from '@/i18n/testing/ship';
import { ServiceException } from '@/lib/errors';
import { DESCRIPTION_MAX_LENGTH } from '@/lib/signup-limits';
import { makeId } from '@/lib/ids';
import type { Actor, WorkspaceRole } from '@/lib/policy';
import { chargeRateLimit, RateLimits } from '@/lib/rate-limit';
import { RUN_AGAIN_ENTRY_POINTS } from '@/lib/run-again';
import type { SignupTemplate } from '@/lib/signup-templates';
import { commitToSlot } from '@/services/commitments';
import { copySignup } from '@/services/copy-signup';
import { createSignup, deleteSignup, publishSignup, updateSignup } from '@/services/signups';
import { listFieldsForSignup } from '@/services/slot-fields';
import { listSlotsForSignup, updateSlot } from '@/services/slots';

// The instance's DEFAULT_LOCALE as a test sets it (getEnv() parses the
// environment once): unset unless a test sets it.
const instance = vi.hoisted(() => ({ defaultLocale: undefined as string | undefined }));
vi.mock('@/i18n/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/server')>()),
  instanceDefaultLocale: () => instance.defaultLocale,
}));

interface Fixture {
  db: Db;
  workspaceId: string;
  organizerId: string;
  actor: Actor;
}

async function setupWorkspace(role: WorkspaceRole = 'owner'): Promise<Fixture> {
  const db = getDb();
  const organizerId = makeId('org');
  const workspaceId = makeId('ws');
  const slug = `test-${workspaceId.slice(-8).toLowerCase()}`;
  const email = `${slug}@example.test`;
  await db.transaction(async (tx) => {
    await tx.insert(organizers).values({ id: organizerId, email, name: 'Test Org' });
    await tx.insert(workspaces).values({
      id: workspaceId,
      slug,
      name: 'Test Workspace',
      type: 'personal',
      plan: 'free',
    });
    await tx.insert(workspaceMembers).values({
      id: makeId('mem'),
      workspaceId,
      organizerId,
      role,
      status: 'active',
    });
  });
  const actor: Actor = {
    kind: 'organizer',
    id: organizerId,
    email,
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: role },
  };
  return { db, workspaceId, organizerId, actor };
}

async function teardownWorkspace({ db, workspaceId, organizerId }: Fixture): Promise<void> {
  await db
    .delete(rateLimits)
    .where(
      and(
        eq(rateLimits.bucket, RateLimits.signupCreatePerOrganizer.bucket),
        eq(rateLimits.subject, organizerId),
      ),
    );
  await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
  await db.delete(organizers).where(eq(organizers.id, organizerId));
}

/**
 * Last season's snack duty: a text, a date, a time, a number and a list field,
 * and three slots, shown in an order that isn't their dates' order.
 */
const SNACKS: SignupTemplate = {
  id: 'test',
  fields: [
    {
      ref: 'what',
      label: 'What',
      fieldType: 'text',
      sortOrder: 0,
      config: { fieldType: 'text', maxLength: 80 },
    },
    { ref: 'date', label: 'Date', fieldType: 'date', sortOrder: 1, config: { fieldType: 'date' } },
    { ref: 'time', label: 'Time', fieldType: 'time', sortOrder: 2, config: { fieldType: 'time' } },
    {
      ref: 'servings',
      label: 'Servings',
      fieldType: 'number',
      sortOrder: 3,
      config: { fieldType: 'number', unit: 'people' },
    },
    {
      ref: 'size',
      label: 'Size',
      fieldType: 'enum',
      sortOrder: 4,
      config: { fieldType: 'enum', choices: ['Small', 'Large'] },
    },
  ],
  slots: [
    {
      values: { what: 'Orange slices', date: '2026-04-11', time: '09:00', size: 'Large' },
      capacity: 2,
    },
    { values: { what: 'Fruit and water', date: '2026-04-04', servings: 12 }, capacity: 1 },
    { values: { what: 'Team photo snacks', date: '2026-04-18' }, capacity: null },
  ],
};

/** The slots' values, in the order the signup shows them. */
async function valuesOf(db: Db, signupId: string) {
  return (await listSlotsForSignup(db, signupId)).map((slot) => slot.values);
}

async function createdPayload(db: Db, signupId: string) {
  const [row] = await db
    .select({ payload: activity.payload })
    .from(activity)
    .where(and(eq(activity.signupId, signupId), eq(activity.eventType, 'signup.created')));
  return row?.payload as Record<string, unknown> | undefined;
}

async function signupsIn(db: Db, workspaceId: string) {
  return db
    .select({ id: signups.id, title: signups.title })
    .from(signups)
    .where(eq(signups.workspaceId, workspaceId));
}

async function quotaUsed({ db, organizerId }: Fixture): Promise<number> {
  const rows = await db
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(
      and(
        eq(rateLimits.bucket, RateLimits.signupCreatePerOrganizer.bucket),
        eq(rateLimits.subject, organizerId),
      ),
    );
  return rows.reduce((sum, row) => sum + row.count, 0);
}

/**
 * Today, for a copy whose first date must not have passed: fixed, so a first
 * date these tests move to stays ahead of it.
 */
const TODAY = '2026-12-01';

function rejectsWith(code: string) {
  return (e: unknown) => e instanceof ServiceException && e.serviceError.code === code;
}

describe('copySignup (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterEach(async () => {
    instance.defaultLocale = undefined;
    await fx.db
      .delete(rateLimits)
      .where(
        and(
          eq(rateLimits.bucket, RateLimits.signupCreatePerOrganizer.bucket),
          eq(rateLimits.subject, fx.organizerId),
        ),
      );
  });

  afterAll(async () => {
    await teardownWorkspace(fx);
  });

  /** A published copy of `SNACKS`, with someone signed up for its first slot. */
  async function lastSeason(title = 'Snack duty — Spring season') {
    const created = await createSignup(
      fx.db,
      fx.actor,
      fx.workspaceId,
      {
        title,
        description: 'Bring it to the field by 8:45.',
        tags: ['soccer'],
        closesAt: '2026-04-01T12:00:00.000Z',
        settings: { requireEmail: false, sendReminders: false, groupByFieldRefs: ['date'] },
      },
      { template: SNACKS },
    );
    if (!created.ok) throw new Error(`setup failed: ${created.error.message}`);
    const id = created.value.id;
    const published = await publishSignup(fx.db, fx.actor, id);
    if (!published.ok) throw new Error(`setup failed: ${published.error.message}`);
    const [first] = await listSlotsForSignup(fx.db, id);
    if (!first) throw new Error('setup failed: no slot');
    const signedUp = await commitToSlot(fx.db, first.id, { name: 'Pat Example', quantity: 1 });
    if (!signedUp.ok) throw new Error(`setup failed: ${signedUp.error.message}`);
    return created.value;
  }

  it('makes a draft with the same description, fields, slots and settings, and nobody signed up', async () => {
    const source = await lastSeason();
    // A slot closed on its own (only the API can) starts open in the copy.
    const [, second] = await listSlotsForSignup(fx.db, source.id);
    expect((await updateSlot(fx.db, fx.actor, second!.id, { status: 'closed' })).ok).toBe(true);

    const r = await copySignup(fx.db, fx.actor, source.id, { title: 'Snack duty — Fall season' });
    if (!r.ok) throw new Error(r.error.message);
    const copy = r.value;

    expect(copy.id).not.toBe(source.id);
    expect(copy).toMatchObject({
      title: 'Snack duty — Fall season',
      description: 'Bring it to the field by 8:45.',
      tags: ['soccer'],
      status: 'draft',
      workspaceId: fx.workspaceId,
      organizerId: fx.organizerId,
      closesAt: null,
    });
    expect(copy.slug).not.toBe(source.slug);
    expect(copy.settings).toMatchObject({
      requireEmail: false,
      sendReminders: false,
      groupByFieldRefs: ['date'],
      reminderFromFieldRef: 'date',
    });

    const strip = ({ id: _id, ...field }: { id: string }) => field;
    expect((await listFieldsForSignup(fx.db, copy.id)).map(strip)).toEqual(
      (await listFieldsForSignup(fx.db, source.id)).map(strip),
    );

    const [sourceSlots, copySlots] = await Promise.all([
      listSlotsForSignup(fx.db, source.id),
      listSlotsForSignup(fx.db, copy.id),
    ]);
    const shape = (s: (typeof copySlots)[number]) => ({
      values: s.values,
      capacity: s.capacity,
      slotAt: s.slotAt,
    });
    expect(copySlots.map(shape)).toEqual(sourceSlots.map(shape));
    expect(copySlots.map((s) => s.status)).toEqual(['open', 'open', 'open']);
    const sourceIds = new Set(sourceSlots.map((s) => s.id));
    expect(copySlots.filter((s) => sourceIds.has(s.id))).toEqual([]);

    // Nobody's sign-up comes along, and the copy's only activity is its creation.
    const copied = await fx.db
      .select({ id: commitments.id })
      .from(commitments)
      .where(eq(commitments.signupId, copy.id));
    expect(copied).toHaveLength(0);
    const events = await fx.db
      .select({ eventType: activity.eventType, payload: activity.payload })
      .from(activity)
      .where(eq(activity.signupId, copy.id));
    expect(events).toEqual([
      {
        eventType: 'signup.created',
        payload: expect.objectContaining({
          templateId: 'copy',
          copiedFrom: source.id,
          shiftedDays: 0,
          fieldsAdded: 5,
          slotsAdded: 3,
        }),
      },
    ]);
  });

  it('leaves the original as it was, with its sign-up', async () => {
    const source = await lastSeason();
    const before = await fx.db.select().from(signups).where(eq(signups.id, source.id));
    const slotsBefore = await listSlotsForSignup(fx.db, source.id);

    expect((await copySignup(fx.db, fx.actor, source.id, {})).ok).toBe(true);

    expect(await fx.db.select().from(signups).where(eq(signups.id, source.id))).toEqual(before);
    expect(await listSlotsForSignup(fx.db, source.id)).toEqual(slotsBefore);
    const signedUp = await fx.db
      .select({ id: commitments.id })
      .from(commitments)
      .where(eq(commitments.signupId, source.id));
    expect(signedUp).toHaveLength(1);
  });

  it('keeps the original’s title when none is given, and trims one that is', async () => {
    const source = await lastSeason('Snack duty — Kept title');
    const kept = await copySignup(fx.db, fx.actor, source.id, {});
    expect(kept.ok && kept.value.title).toBe('Snack duty — Kept title');
    const trimmed = await copySignup(fx.db, fx.actor, source.id, { title: '  Next season  ' });
    expect(trimmed.ok && trimmed.value.title).toBe('Next season');
  });

  // The Run it again card shows the description to change, since it can name
  // the dates the copy moves.
  it('takes the description given, trimmed, and gives none for an empty one', async () => {
    const source = await lastSeason();
    const given = await copySignup(fx.db, fx.actor, source.id, {
      description: '  Bring it to the field by 8:30.\nSeason starts Saturday 3 April.  ',
    });
    if (!given.ok) throw new Error(given.error.message);
    expect(given.value.description).toBe(
      'Bring it to the field by 8:30.\nSeason starts Saturday 3 April.',
    );
    for (const description of ['', '   ']) {
      const none = await copySignup(fx.db, fx.actor, source.id, { description });
      if (!none.ok) throw new Error(none.error.message);
      expect(none.value.description).toBe('');
    }
    // The original keeps its own.
    const [original] = await fx.db
      .select({ description: signups.description })
      .from(signups)
      .where(eq(signups.id, source.id));
    expect(original?.description).toBe('Bring it to the field by 8:45.');
  });

  it('refuses a description longer than a signup’s, and charges nothing', async () => {
    const source = await lastSeason();
    const used = await quotaUsed(fx);
    const r = await copySignup(fx.db, fx.actor, source.id, {
      description: 'x'.repeat(DESCRIPTION_MAX_LENGTH + 1),
    });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatchObject({ code: 'invalid_input', field: 'description' });
    expect(await quotaUsed(fx)).toBe(used);
  });

  it('moves every date so the earliest is the first date, and the slots’ instants with them', async () => {
    const source = await lastSeason();
    const r = await copySignup(
      fx.db,
      fx.actor,
      source.id,
      { title: 'Snack duty — Spring next year', firstDate: '2027-04-03' },
      { today: TODAY },
    );
    if (!r.ok) throw new Error(r.error.message);

    // 2026-04-04 to 2027-04-03 is 364 days: 52 weeks, so every slot keeps its weekday.
    expect(await valuesOf(fx.db, r.value.id)).toEqual([
      { what: 'Orange slices', date: '2027-04-10', time: '09:00', size: 'Large' },
      { what: 'Fruit and water', date: '2027-04-03', servings: 12 },
      { what: 'Team photo snacks', date: '2027-04-17' },
    ]);
    const instants = (await listSlotsForSignup(fx.db, r.value.id)).map((s) =>
      s.slotAt?.toISOString(),
    );
    expect(instants).toEqual([
      '2027-04-10T09:00:00.000Z',
      '2027-04-03T12:00:00.000Z',
      '2027-04-17T12:00:00.000Z',
    ]);
    expect(await createdPayload(fx.db, r.value.id)).toMatchObject({
      templateId: 'copy',
      copiedFrom: source.id,
      shiftedDays: 364,
    });
  });

  // The entry points on a finished signup carry where they were (`via`), from
  // a closed list the caller has already checked (`runAgainEntryPoint`).
  it('records where Run it again was chosen, and nothing when it wasn’t', async () => {
    const source = await lastSeason();
    for (const via of RUN_AGAIN_ENTRY_POINTS) {
      const r = await copySignup(fx.db, fx.actor, source.id, {}, { via });
      if (!r.ok) throw new Error(r.error.message);
      expect(await createdPayload(fx.db, r.value.id)).toMatchObject({
        templateId: 'copy',
        copiedFrom: source.id,
        via,
      });
    }
    const plain = await copySignup(fx.db, fx.actor, source.id, {});
    if (!plain.ok) throw new Error(plain.error.message);
    expect(await createdPayload(fx.db, plain.value.id)).not.toHaveProperty('via');
  });

  it('records 0 days for a first date on a signup with no dates', async () => {
    const created = await createSignup(
      fx.db,
      fx.actor,
      fx.workspaceId,
      { title: 'Potluck dishes' },
      {
        template: {
          id: 'test',
          fields: [SNACKS.fields[0]!],
          slots: [{ values: { what: 'Salad' }, capacity: 3 }],
        },
      },
    );
    if (!created.ok) throw new Error(created.error.message);
    const r = await copySignup(
      fx.db,
      fx.actor,
      created.value.id,
      { firstDate: '2027-01-01' },
      { today: TODAY },
    );
    if (!r.ok) throw new Error(r.error.message);
    expect(await valuesOf(fx.db, r.value.id)).toEqual([{ what: 'Salad' }]);
    expect(await createdPayload(fx.db, r.value.id)).toMatchObject({ shiftedDays: 0 });
  });

  it.each([
    ['not a date', 'next Saturday', undefined],
    ['a day that does not exist', '2027-02-30', undefined],
    ['before 1900', '1899-12-31', 'date_too_early'],
    // The slots' dates span two weeks, so the last would move past 9999-12-31.
    ['so late that a later date would pass the last day a date can have', '9999-12-25', undefined],
  ])('refuses a first date that is %s, and charges nothing', async (_, firstDate, reason) => {
    const source = await lastSeason();
    const before = (await signupsIn(fx.db, fx.workspaceId)).length;
    const used = await quotaUsed(fx);
    const r = await copySignup(fx.db, fx.actor, source.id, { firstDate });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatchObject({ code: 'invalid_input', field: 'firstDate' });
    expect(r.error.details?.reason).toBe(reason);
    expect(await signupsIn(fx.db, fx.workspaceId)).toHaveLength(before);
    expect(await quotaUsed(fx)).toBe(used);
  });

  // Slot dates show no year, so a year typed wrong reads right on every
  // screen but the calendar.
  it('refuses a first date before today with its reason, and charges nothing', async () => {
    const source = await lastSeason();
    const before = (await signupsIn(fx.db, fx.workspaceId)).length;
    const used = await quotaUsed(fx);
    for (const firstDate of ['2026-11-30', '2025-12-01']) {
      const r = await copySignup(fx.db, fx.actor, source.id, { firstDate }, { today: TODAY });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error).toMatchObject({
        code: 'invalid_input',
        field: 'firstDate',
        received: firstDate,
        details: { reason: 'first_date_passed' },
      });
    }
    expect(await signupsIn(fx.db, fx.workspaceId)).toHaveLength(before);
    expect(await quotaUsed(fx)).toBe(used);
  });

  it('takes today as a first date', async () => {
    const source = await lastSeason();
    const r = await copySignup(fx.db, fx.actor, source.id, { firstDate: TODAY }, { today: TODAY });
    if (!r.ok) throw new Error(r.error.message);
    expect((await valuesOf(fx.db, r.value.id)).map((values) => values.date)).toEqual([
      '2026-12-08',
      '2026-12-01',
      '2026-12-15',
    ]);
  });

  it('judges a first date against today’s UTC day when not told the day', async () => {
    const source = await lastSeason();
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.parse(today) - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const passed = await copySignup(fx.db, fx.actor, source.id, { firstDate: yesterday });
    expect(!passed.ok && passed.error.details?.reason).toBe('first_date_passed');
    const kept = await copySignup(fx.db, fx.actor, source.id, { firstDate: today });
    expect(kept.ok).toBe(true);
  });

  // Run it again keeps last time's dates when no first date is given, passed
  // or not, as the organizer who wants them can choose to.
  it('keeps dates that have passed when no first date is given', async () => {
    const source = await lastSeason();
    const r = await copySignup(fx.db, fx.actor, source.id, {}, { today: TODAY });
    if (!r.ok) throw new Error(r.error.message);
    expect((await valuesOf(fx.db, r.value.id)).map((values) => values.date)).toEqual([
      '2026-04-11',
      '2026-04-04',
      '2026-04-18',
    ]);
  });

  it('refuses a title that is too short with its reason, and charges nothing', async () => {
    const source = await lastSeason();
    const used = await quotaUsed(fx);
    const r = await copySignup(fx.db, fx.actor, source.id, { title: ' a ' });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatchObject({
      code: 'invalid_input',
      details: { reason: 'title_too_short' },
    });
    expect(await quotaUsed(fx)).toBe(used);
  });

  it('refuses a key it doesn’t take', async () => {
    const source = await lastSeason();
    const r = await copySignup(fx.db, fx.actor, source.id, { title: 'Again', closesAt: null });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error.code).toBe('invalid_input');
  });

  it('refuses a viewer before charging the quota or copying anything', async () => {
    const source = await lastSeason();
    const viewer: Actor = {
      kind: 'organizer',
      id: makeId('org'),
      email: 'viewer@example.test',
      workspaceIds: [fx.workspaceId],
      workspaceRoles: { [fx.workspaceId]: 'viewer' },
    };
    const before = (await signupsIn(fx.db, fx.workspaceId)).length;
    await expect(copySignup(fx.db, viewer, source.id, { title: 'Viewer copy' })).rejects.toSatisfy(
      rejectsWith('forbidden'),
    );
    expect(await signupsIn(fx.db, fx.workspaceId)).toHaveLength(before);
    const charged = await fx.db
      .select({ count: rateLimits.count })
      .from(rateLimits)
      .where(eq(rateLimits.subject, viewer.id));
    expect(charged).toHaveLength(0);
  });

  it('refuses someone outside the workspace', async () => {
    const source = await lastSeason();
    const other = await setupWorkspace();
    try {
      await expect(copySignup(other.db, other.actor, source.id, {})).rejects.toSatisfy(
        rejectsWith('forbidden'),
      );
      expect(await signupsIn(other.db, other.workspaceId)).toHaveLength(0);
    } finally {
      await teardownWorkspace(other);
    }
  });

  it('refuses a deleted signup as not found, and charges nothing', async () => {
    const source = await lastSeason();
    expect((await deleteSignup(fx.db, fx.actor, source.id)).ok).toBe(true);
    const used = await quotaUsed(fx);
    const r = await copySignup(fx.db, fx.actor, source.id, { title: 'From a deleted one' });
    expect(r).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect(await quotaUsed(fx)).toBe(used);
    const rows = await fx.db
      .select({ id: signups.id })
      .from(signups)
      .where(and(eq(signups.workspaceId, fx.workspaceId), eq(signups.title, 'From a deleted one')));
    expect(rows).toHaveLength(0);
  });

  it('charges the per-organizer create quota, and refuses a copy past it', async () => {
    const source = await lastSeason();
    const policy = RateLimits.signupCreatePerOrganizer;
    // Everything but the last unit of this hour's quota is already spent.
    await chargeRateLimit(fx.db, policy, fx.organizerId, policy.max - 1 - (await quotaUsed(fx)));
    const last = await copySignup(fx.db, fx.actor, source.id, { title: 'The last one' });
    expect(last.ok).toBe(true);
    expect(await quotaUsed(fx)).toBe(policy.max);

    await expect(
      copySignup(fx.db, fx.actor, source.id, { title: 'One too many' }),
    ).rejects.toSatisfy(rejectsWith('rate_limited'));
    const refused = await fx.db
      .select({ id: signups.id })
      .from(signups)
      .where(and(eq(signups.workspaceId, fx.workspaceId), eq(signups.title, 'One too many')));
    expect(refused).toHaveLength(0);
  });

  describe('its language', () => {
    it('keeps the original’s, when it has shipped to participants', async () => {
      ship('participant', ['en', OTHER_LOCALE]);
      const source = await lastSeason();
      expect(
        (await updateSignup(fx.db, fx.actor, source.id, { settings: { locale: OTHER_LOCALE } })).ok,
      ).toBe(true);
      const r = await copySignup(fx.db, fx.actor, source.id, {});
      if (!r.ok) throw new Error(r.error.message);
      expect(r.value.settings.locale).toBe(OTHER_LOCALE);
      expect(await createdPayload(fx.db, r.value.id)).toMatchObject({
        locale: OTHER_LOCALE,
        localeSource: 'copy',
      });
    });

    // An original made before a second language shipped stores none, and
    // reads in the instance's language, else English: so does its copy.
    it('is the one the original reads in when it stores none', async () => {
      ship('participant', ['en', OTHER_LOCALE]);
      const source = await lastSeason();
      expect(source.settings).not.toHaveProperty('locale');
      const english = await copySignup(fx.db, fx.actor, source.id, { title: 'Copy in English' });
      if (!english.ok) throw new Error(english.error.message);
      expect(english.value.settings.locale).toBe('en');
      expect(await createdPayload(fx.db, english.value.id)).toMatchObject({
        locale: 'en',
        localeSource: 'copy',
      });

      instance.defaultLocale = OTHER_LOCALE;
      const r = await copySignup(fx.db, fx.actor, source.id, { title: 'Copy in the instance’s' });
      if (!r.ok) throw new Error(r.error.message);
      expect(r.value.settings.locale).toBe(OTHER_LOCALE);
    });

    it('is the one the original reads in now when its own is no longer shipped', async () => {
      ship('participant', ['en', OTHER_LOCALE]);
      const source = await lastSeason();
      expect(
        (await updateSignup(fx.db, fx.actor, source.id, { settings: { locale: OTHER_LOCALE } })).ok,
      ).toBe(true);
      shipOnlyEnglish();
      ship('participant', ['en', 'xx']);
      const r = await copySignup(fx.db, fx.actor, source.id, {});
      if (!r.ok) throw new Error(r.error.message);
      expect(r.value.settings.locale).toBe('en');

      instance.defaultLocale = 'xx';
      const instances = await copySignup(fx.db, fx.actor, source.id, { title: 'Copy in xx' });
      if (!instances.ok) throw new Error(instances.error.message);
      expect(instances.value.settings.locale).toBe('xx');
      expect(await createdPayload(fx.db, instances.value.id)).toMatchObject({
        locale: 'xx',
        localeSource: 'copy',
      });
    });

    it('stores none while only English has shipped, as a new signup does', async () => {
      shipOnlyEnglish();
      const source = await lastSeason();
      const r = await copySignup(fx.db, fx.actor, source.id, {});
      if (!r.ok) throw new Error(r.error.message);
      expect(r.value.settings).not.toHaveProperty('locale');
      expect(await createdPayload(fx.db, r.value.id)).not.toHaveProperty('localeSource');
    });
  });

  describe('a row saved before today’s rules', () => {
    it('leaves blank a stored value its field now refuses, and copies the rest', async () => {
      const source = await lastSeason();
      const [first] = await listSlotsForSignup(fx.db, source.id);
      // Written straight to the row, as only an older version could have saved it.
      await fx.db
        .update(slots)
        .set({ values: sql`${slots.values} || '{"date": "1066-10-14", "gone": "x"}'::jsonb` })
        .where(eq(slots.id, first!.id));

      const r = await copySignup(
        fx.db,
        fx.actor,
        source.id,
        { firstDate: '2027-04-03' },
        { today: TODAY },
      );
      if (!r.ok) throw new Error(r.error.message);
      expect(await valuesOf(fx.db, r.value.id)).toEqual([
        { what: 'Orange slices', time: '09:00', size: 'Large' },
        { what: 'Fruit and water', date: '2027-04-03', servings: 12 },
        { what: 'Team photo snacks', date: '2027-04-17' },
      ]);
    });

    it('copies a list whose stored choices are padded or repeated, as they are stored now', async () => {
      const source = await lastSeason();
      await fx.db
        .update(slotFields)
        .set({ config: { fieldType: 'enum', choices: [' Small', 'Large', 'Large ', ''] } })
        .where(and(eq(slotFields.signupId, source.id), eq(slotFields.ref, 'size')));

      const r = await copySignup(fx.db, fx.actor, source.id, {});
      if (!r.ok) throw new Error(r.error.message);
      const fields = await fx.db
        .select({ config: slotFields.config })
        .from(slotFields)
        .where(and(eq(slotFields.signupId, r.value.id), eq(slotFields.ref, 'size')))
        .orderBy(asc(slotFields.sortOrder));
      expect(fields).toEqual([{ config: { fieldType: 'enum', choices: ['Small', 'Large'] } }]);
      expect((await valuesOf(fx.db, r.value.id))[0]).toMatchObject({ size: 'Large' });
    });

    it('keeps a value chosen from a padded choice, trimmed as the choice now is', async () => {
      const source = await lastSeason();
      await fx.db
        .update(slotFields)
        .set({ config: { fieldType: 'enum', choices: [' Small ', 'Large'] } })
        .where(and(eq(slotFields.signupId, source.id), eq(slotFields.ref, 'size')));
      const [first] = await listSlotsForSignup(fx.db, source.id);
      await fx.db
        .update(slots)
        .set({ values: sql`${slots.values} || '{"size": " Small "}'::jsonb` })
        .where(eq(slots.id, first!.id));

      const r = await copySignup(fx.db, fx.actor, source.id, {});
      if (!r.ok) throw new Error(r.error.message);
      expect((await valuesOf(fx.db, r.value.id))[0]).toMatchObject({ size: 'Small' });
    });
  });
});
