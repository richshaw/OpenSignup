import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray, sql } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { organizers } from '@/db/schema/organizers';
import { signups } from '@/db/schema/signups';
import { slots } from '@/db/schema/slots';
import { workspaces } from '@/db/schema/workspaces';
import { makeId } from '@/lib/ids';
import { signupShutReason, slotInLockout } from '@/lib/signup-closing';
import { signupShutReasonSql, slotInLockoutSql } from './signup-closing-sql';

/** `hours` from now (negative for ago), as SQL, so each row is placed at the database's clock. */
const fromNow = (hours: number) => sql`now() + make_interval(secs => ${hours * 3600})`;

// Each SQL rule against its TypeScript twin on the same rows, at the same
// instant: the statement's own now(), read in the same select and handed to
// the TypeScript as `now`.
describe('the closing rules in SQL (db)', () => {
  let db: Db;
  const organizerId = makeId('org');
  const workspaceId = makeId('ws');
  const signupIds: string[] = [];

  async function addSignup(over: {
    status: string;
    closesInHours?: number | null;
    settings?: Record<string, unknown>;
  }): Promise<string> {
    const id = makeId('sig');
    await db.insert(signups).values({
      id,
      workspaceId,
      organizerId,
      slug: `closing-${id.slice(-10).toLowerCase()}`,
      title: 'Closing rules',
      status: over.status,
      closesAt:
        over.closesInHours === undefined || over.closesInHours === null
          ? null
          : fromNow(over.closesInHours),
      settings: over.settings ?? {},
    });
    signupIds.push(id);
    return id;
  }

  beforeAll(async () => {
    db = getDb();
    await db.insert(organizers).values({
      id: organizerId,
      email: `closing-${organizerId.slice(-8).toLowerCase()}@example.test`,
      name: 'Pat Example',
    });
    await db.insert(workspaces).values({
      id: workspaceId,
      slug: `closing-${workspaceId.slice(-8).toLowerCase()}`,
      name: 'Closing rules',
      type: 'personal',
      plan: 'free',
    });
  });

  afterAll(async () => {
    await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    await db.delete(organizers).where(eq(organizers.id, organizerId));
  });

  it('says why a signup is shut, as signupShutReason does', async () => {
    const cases = [
      { status: 'open' },
      { status: 'open', closesInHours: 5 },
      { status: 'open', closesInHours: -5 },
      { status: 'draft' },
      { status: 'closed' },
      { status: 'closed', closesInHours: -5 },
      { status: 'archived', closesInHours: 5 },
    ];
    const ids = [];
    for (const c of cases) ids.push(await addSignup(c));
    const rows = await db
      .select({
        status: signups.status,
        closesAt: signups.closesAt,
        reason: signupShutReasonSql,
        now: sql<string>`now()::text`,
      })
      .from(signups)
      .where(inArray(signups.id, ids));
    expect(rows).toHaveLength(cases.length);
    for (const row of rows) {
      expect(row.reason).toBe(signupShutReason(row, Date.parse(row.now)));
    }
    // Every answer there is, so the comparison means something.
    expect(new Set(rows.map((r) => r.reason))).toEqual(new Set([null, 'status', 'closes_at']));
  });

  it('says a slot is in the lockout, as slotInLockout does', async () => {
    const settingsCases: Record<string, unknown>[] = [
      {},
      { lockoutHoursBeforeSlot: 0 },
      { lockoutHoursBeforeSlot: null },
      { lockoutHoursBeforeSlot: 24 },
      { lockoutHoursBeforeSlot: 2 },
    ];
    // Away from each cutoff by an hour or more, so the instant can't matter.
    const slotHours: (number | null)[] = [null, -3, 1, 3, 23, 25, 100];
    for (const settings of settingsCases) {
      const signupId = await addSignup({ status: 'open', settings });
      await db.insert(slots).values(
        slotHours.map((hours, i) => ({
          id: makeId('slot'),
          signupId,
          workspaceId,
          ref: `s${i}`,
          slotAt: hours === null ? null : fromNow(hours),
        })),
      );
    }
    const rows = await db
      .select({
        settings: signups.settings,
        slotAt: slots.slotAt,
        inLockout: slotInLockoutSql(signups.settings, slots.slotAt),
        now: sql<string>`now()::text`,
      })
      .from(slots)
      .innerJoin(signups, eq(signups.id, slots.signupId))
      .where(inArray(signups.id, signupIds));
    expect(rows).toHaveLength(settingsCases.length * slotHours.length);
    for (const row of rows) {
      expect(row.inLockout).toBe(slotInLockout(row.settings, row.slotAt, Date.parse(row.now)));
    }
    expect(rows.filter((r) => r.inLockout).length).toBeGreaterThan(0);
    expect(rows.filter((r) => !r.inLockout).length).toBeGreaterThan(0);
  });
});
