import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { commitments } from '@/db/schema/commitments';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { rateLimits } from '@/db/schema/rate-limits';
import { signups } from '@/db/schema/signups';
import { workspaces } from '@/db/schema/workspaces';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { ship, shipOnlyEnglish } from '@/i18n/testing/ship';
import { ServiceException } from '@/lib/errors';
import { makeId } from '@/lib/ids';
import type { Actor, WorkspaceRole } from '@/lib/policy';
import { chargeRateLimit, RateLimits } from '@/lib/rate-limit';
import type { SignupStarter } from '@/lib/signup-starters';
import { TEST_STARTER } from '@/lib/testing/starter';
import { listFieldsForSignup } from '@/services/slot-fields';
import { listSlotsForSignup } from '@/services/slots';
import { createFromStarter } from '@/services/starters';
import { signupRef } from '@/services/testing/signup-ref';

// The site's starters, as a test sets them. Mocked rather than read from
// src/lib/site-starters.ts, which a site fills in its own copy of: these
// tests must pass there too.
const registry = vi.hoisted(() => ({ starters: [] as SignupStarter[] }));
vi.mock('@/lib/site-starters', () => ({
  get SITE_STARTERS() {
    return registry.starters;
  },
}));

// A Thursday. The test starter's dates are a Friday in March 2026.
const TODAY = '2026-12-03';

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

async function clearQuota({ db, organizerId }: Fixture): Promise<void> {
  await db
    .delete(rateLimits)
    .where(
      and(
        eq(rateLimits.bucket, RateLimits.signupCreatePerOrganizer.bucket),
        eq(rateLimits.subject, organizerId),
      ),
    );
}

async function teardownWorkspace(fx: Fixture): Promise<void> {
  await clearQuota(fx);
  await fx.db.delete(workspaces).where(eq(workspaces.id, fx.workspaceId));
  await fx.db.delete(organizers).where(eq(organizers.id, fx.organizerId));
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

async function createdPayload(db: Db, signupId: string) {
  const [row] = await db
    .select({ payload: activity.payload })
    .from(activity)
    .where(and(eq(activity.signupId, signupId), eq(activity.eventType, 'signup.created')));
  return row?.payload as Record<string, unknown> | undefined;
}

async function countSignups(db: Db, workspaceId: string): Promise<number> {
  return (
    await db.select({ id: signups.id }).from(signups).where(eq(signups.workspaceId, workspaceId))
  ).length;
}

function rejectsWith(code: string) {
  return (e: unknown) => e instanceof ServiceException && e.serviceError.code === code;
}

describe('createFromStarter (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterEach(async () => {
    registry.starters = [];
    await clearQuota(fx);
  });

  afterAll(async () => {
    await teardownWorkspace(fx);
  });

  it('makes a draft with the starter’s title, fields and slots, its dates moved on, and nobody signed up', async () => {
    registry.starters = [TEST_STARTER];
    const r = await createFromStarter(fx.db, fx.actor, fx.workspaceId, 'bake-sale', TODAY);
    if (!r.ok) throw new Error(r.error.message);
    const signup = r.value;
    expect(signup).toMatchObject({
      workspaceId: fx.workspaceId,
      organizerId: fx.organizerId,
      status: 'draft',
      title: 'School bake sale',
      description: TEST_STARTER.description,
    });
    expect(signup.settings).toMatchObject({
      groupByFieldRefs: ['kind'],
      reminderFromFieldRef: 'date',
    });

    const fields = await listFieldsForSignup(fx.db, await signupRef(fx.db, signup.id));
    expect(fields.map((f) => [f.ref, f.label, f.fieldType])).toEqual([
      ['what', 'What', 'text'],
      ['date', 'Date', 'date'],
      ['kind', 'Kind', 'enum'],
    ]);
    expect(fields[2]?.config).toEqual({ fieldType: 'enum', choices: ['Cakes', 'Cookies', 'Help'] });

    const slots = await listSlotsForSignup(fx.db, await signupRef(fx.db, signup.id));
    expect(slots.map((s) => [s.values.what, s.values.date, s.values.kind, s.capacity])).toEqual([
      ['Chocolate cake', '2026-12-11', 'Cakes', 1],
      ['Any cupcakes', '2026-12-11', 'Cakes', 3],
      ['Any cookies', '2026-12-11', 'Cookies', 4],
      ['Set up the tables', '2026-12-11', 'Help', 2],
      ['Run the till', '2026-12-11', 'Help', 2],
    ]);
    // Each slot's instant is the moved date, so reminders follow it.
    expect(slots.every((s) => s.slotAt?.toISOString() === '2026-12-11T12:00:00.000Z')).toBe(true);
    const taken = await fx.db
      .select({ id: commitments.id })
      .from(commitments)
      .where(eq(commitments.signupId, signup.id));
    expect(taken).toHaveLength(0);
  });

  it('records the starter’s key on signup.created', async () => {
    registry.starters = [TEST_STARTER];
    const r = await createFromStarter(fx.db, fx.actor, fx.workspaceId, 'bake-sale', TODAY);
    if (!r.ok) throw new Error(r.error.message);
    expect(await createdPayload(fx.db, r.value.id)).toMatchObject({
      templateId: 'starter',
      starter: 'bake-sale',
      fieldsAdded: 3,
      slotsAdded: 5,
    });
  });

  it('gives each draft a link of its own', async () => {
    registry.starters = [TEST_STARTER];
    const first = await createFromStarter(fx.db, fx.actor, fx.workspaceId, 'bake-sale', TODAY);
    const second = await createFromStarter(fx.db, fx.actor, fx.workspaceId, 'bake-sale', TODAY);
    if (!first.ok || !second.ok) throw new Error('create failed');
    expect(first.value.slug).not.toBe(second.value.slug);
  });

  it('refuses a key no starter has as not found, and charges nothing', async () => {
    registry.starters = [TEST_STARTER];
    const before = await countSignups(fx.db, fx.workspaceId);
    const r = await createFromStarter(fx.db, fx.actor, fx.workspaceId, 'potluck', TODAY);
    expect(r).toMatchObject({ ok: false, error: { code: 'not_found', field: 'starter' } });
    expect(await quotaUsed(fx)).toBe(0);
    expect(await countSignups(fx.db, fx.workspaceId)).toBe(before);
  });

  it('makes nothing on a site with no starters', async () => {
    const r = await createFromStarter(fx.db, fx.actor, fx.workspaceId, 'bake-sale', TODAY);
    expect(r).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });

  it('refuses a viewer before charging the quota or making anything', async () => {
    registry.starters = [TEST_STARTER];
    const viewer: Actor = {
      kind: 'organizer',
      id: makeId('org'),
      email: 'viewer@example.test',
      workspaceIds: [fx.workspaceId],
      workspaceRoles: { [fx.workspaceId]: 'viewer' },
    };
    const before = await countSignups(fx.db, fx.workspaceId);
    await expect(
      createFromStarter(fx.db, viewer, fx.workspaceId, 'bake-sale', TODAY),
    ).rejects.toSatisfy(rejectsWith('forbidden'));
    expect(await countSignups(fx.db, fx.workspaceId)).toBe(before);
    const charged = await fx.db
      .select({ count: rateLimits.count })
      .from(rateLimits)
      .where(eq(rateLimits.subject, viewer.id));
    expect(charged).toHaveLength(0);
  });

  it('refuses someone outside the workspace', async () => {
    registry.starters = [TEST_STARTER];
    const other = await setupWorkspace();
    try {
      await expect(
        createFromStarter(other.db, other.actor, fx.workspaceId, 'bake-sale', TODAY),
      ).rejects.toSatisfy(rejectsWith('forbidden'));
    } finally {
      await teardownWorkspace(other);
    }
  });

  it('charges the per-organizer create quota, and refuses a draft past it', async () => {
    registry.starters = [TEST_STARTER];
    const policy = RateLimits.signupCreatePerOrganizer;
    // Everything but the last unit of this hour's quota is already spent.
    await chargeRateLimit(fx.db, policy, fx.organizerId, policy.max - 1);
    const last = await createFromStarter(fx.db, fx.actor, fx.workspaceId, 'bake-sale', TODAY);
    expect(last.ok).toBe(true);
    expect(await quotaUsed(fx)).toBe(policy.max);

    const before = await countSignups(fx.db, fx.workspaceId);
    await expect(
      createFromStarter(fx.db, fx.actor, fx.workspaceId, 'bake-sale', TODAY),
    ).rejects.toSatisfy(rejectsWith('rate_limited'));
    expect(await countSignups(fx.db, fx.workspaceId)).toBe(before);
  });

  describe('its language', () => {
    it('is the starter’s, whatever the organizer’s, while languages can be chosen', async () => {
      ship('participant', ['en', OTHER_LOCALE]);
      registry.starters = [{ ...TEST_STARTER, key: 'other', locale: OTHER_LOCALE }];
      const r = await createFromStarter(fx.db, fx.actor, fx.workspaceId, 'other', TODAY);
      if (!r.ok) throw new Error(r.error.message);
      expect(r.value.settings.locale).toBe(OTHER_LOCALE);
      expect(await createdPayload(fx.db, r.value.id)).toMatchObject({
        locale: OTHER_LOCALE,
        localeSource: 'starter',
      });
    });

    it('stores none while only English has shipped, as a new signup does', async () => {
      shipOnlyEnglish();
      registry.starters = [TEST_STARTER];
      const r = await createFromStarter(fx.db, fx.actor, fx.workspaceId, 'bake-sale', TODAY);
      if (!r.ok) throw new Error(r.error.message);
      expect(r.value.settings).not.toHaveProperty('locale');
      expect(await createdPayload(fx.db, r.value.id)).not.toHaveProperty('localeSource');
    });

    it('offers no starter in a language that hasn’t shipped, and charges nothing', async () => {
      shipOnlyEnglish();
      registry.starters = [{ ...TEST_STARTER, locale: OTHER_LOCALE }];
      const r = await createFromStarter(fx.db, fx.actor, fx.workspaceId, 'bake-sale', TODAY);
      expect(r).toMatchObject({ ok: false, error: { code: 'not_found' } });
      expect(await quotaUsed(fx)).toBe(0);
    });
  });
});
