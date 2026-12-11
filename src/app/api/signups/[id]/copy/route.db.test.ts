import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { getDb, type Db } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { rateLimits } from '@/db/schema/rate-limits';
import { signups } from '@/db/schema/signups';
import { workspaces } from '@/db/schema/workspaces';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import { chargeRateLimit, RateLimits } from '@/lib/rate-limit';
import { createSignup, deleteSignup } from '@/services/signups';
import { listSlotsForSignup } from '@/services/slots';
import { GET } from '../route';
import { POST } from './route';

// The session is stubbed; the route, service, policy, rate limit and database are real.
const route = vi.hoisted(() => ({ actor: undefined as unknown }));
vi.mock('@/auth/session', async () => {
  const { sessionOf } = await import('@/auth/testing/session');
  return { getOrganizerSession: async () => sessionOf(route.actor as Actor | undefined) };
});

const BUCKET = RateLimits.signupCreatePerOrganizer.bucket;

interface Envelope {
  data?: { id: string; slug: string; title: string; status: string };
  _links?: Record<string, { href: string; method: string }>;
  error?: { code: string; field?: string; details?: Record<string, unknown> };
}

describe('POST /api/signups/[id]/copy (db)', () => {
  const db: Db = getDb();
  const ownerId = makeId('org');
  const viewerId = makeId('org');
  const workspaceId = makeId('ws');
  const owner: Actor = {
    kind: 'organizer',
    id: ownerId,
    email: 'pat@example.com',
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'owner' },
  };
  const viewer: Actor = {
    kind: 'organizer',
    id: viewerId,
    email: 'sam@example.com',
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'viewer' },
  };
  let sourceId: string;

  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await tx.insert(organizers).values([
        { id: ownerId, email: `${ownerId.toLowerCase()}@example.test` },
        { id: viewerId, email: `${viewerId.toLowerCase()}@example.test` },
      ]);
      await tx.insert(workspaces).values({
        id: workspaceId,
        slug: `copy-${workspaceId.slice(-10).toLowerCase()}`,
        name: 'Copy test',
        type: 'personal',
        plan: 'free',
      });
      await tx.insert(workspaceMembers).values([
        { id: makeId('mem'), workspaceId, organizerId: ownerId, role: 'owner', status: 'active' },
        { id: makeId('mem'), workspaceId, organizerId: viewerId, role: 'viewer', status: 'active' },
      ]);
    });
    const created = await createSignup(
      db,
      owner,
      workspaceId,
      { title: 'Snack duty — Spring season' },
      {
        template: {
          id: 'test',
          fields: [
            {
              ref: 'what',
              label: 'What',
              fieldType: 'text',
              sortOrder: 0,
              config: { fieldType: 'text', maxLength: 80 },
            },
            {
              ref: 'date',
              label: 'Date',
              fieldType: 'date',
              sortOrder: 1,
              config: { fieldType: 'date' },
            },
          ],
          slots: [
            { values: { what: 'Fruit', date: '2030-04-06' }, capacity: 2, sortOrder: 0 },
            { values: { what: 'Crackers', date: '2030-04-13' }, capacity: 2, sortOrder: 1 },
          ],
        },
      },
    );
    if (!created.ok) throw new Error(`setup failed: ${created.error.message}`);
    sourceId = created.value.id;
  });

  beforeEach(() => {
    route.actor = owner;
  });

  afterEach(async () => {
    await db.delete(rateLimits).where(inArray(rateLimits.subject, [ownerId, viewerId]));
  });

  afterAll(async () => {
    await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    await db.delete(organizers).where(inArray(organizers.id, [ownerId, viewerId]));
  });

  /** POSTs `raw` as it is: no body at all when it is undefined. */
  async function send(id: string, raw: string | undefined) {
    const res = await POST(
      new NextRequest(`http://localhost/api/signups/${id}/copy`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        ...(raw === undefined ? {} : { body: raw }),
      }),
      { params: Promise.resolve({ id }) },
    );
    return { res, json: (await res.json()) as Envelope };
  }

  const copy = (id: string, body: unknown) => send(id, JSON.stringify(body));

  async function charged(subject: string): Promise<number> {
    const [row] = await db
      .select({ n: sql<number>`coalesce(sum(${rateLimits.count}), 0)::int` })
      .from(rateLimits)
      .where(and(eq(rateLimits.bucket, BUCKET), eq(rateLimits.subject, subject)));
    return row?.n ?? 0;
  }

  async function titled(title: string) {
    return db
      .select({ id: signups.id })
      .from(signups)
      .where(and(eq(signups.workspaceId, workspaceId), eq(signups.title, title)));
  }

  it('makes a draft with the dates moved, answers as POST /api/signups does, and charges one unit', async () => {
    const { res, json } = await copy(sourceId, {
      title: 'Snack duty — Autumn season',
      firstDate: '2030-09-07',
    });
    expect(res.status).toBe(200);
    const made = json.data!;
    expect(made).toMatchObject({ title: 'Snack duty — Autumn season', status: 'draft' });
    expect(made.id).not.toBe(sourceId);
    expect(json._links).toEqual({
      self: { href: `/api/signups/${made.id}`, method: 'GET' },
      publish: { href: `/api/signups/${made.id}/publish`, method: 'POST' },
      public: { href: expect.stringMatching(new RegExp(`/s/${made.slug}$`)), method: 'GET' },
    });
    expect(
      (await listSlotsForSignup(db, { id: made.id, workspaceId })).map((s) => s.values),
    ).toEqual([
      { what: 'Fruit', date: '2030-09-07' },
      { what: 'Crackers', date: '2030-09-14' },
    ]);
    const [row] = await db
      .select({ payload: activity.payload })
      .from(activity)
      .where(and(eq(activity.signupId, made.id), eq(activity.eventType, 'signup.created')));
    expect(row?.payload).toMatchObject({
      templateId: 'copy',
      copiedFrom: sourceId,
      shiftedDays: 154,
    });
    expect(row?.payload).not.toHaveProperty('viaClientId');
    expect(await charged(ownerId)).toBe(1);
  });

  it.each([
    ['asks for nothing', '{}'],
    ['is missing', undefined],
  ])(
    'copies under the original’s title with the dates as they are when the body %s',
    async (_name, raw) => {
      const { res, json } = await send(sourceId, raw);
      expect(res.status).toBe(200);
      expect(json.data?.title).toBe('Snack duty — Spring season');
      expect(
        (await listSlotsForSignup(db, { id: json.data!.id, workspaceId })).map(
          (s) => s.values.date,
        ),
      ).toEqual(['2030-04-06', '2030-04-13']);
    },
  );

  it('refuses a body that isn’t JSON with 400 rather than making a plain copy, and charges nothing', async () => {
    const before = await titled('Snack duty — Spring season');
    // A typo (an unquoted key) that would otherwise read as {}: a plain copy.
    const { res, json } = await send(sourceId, '{"title":"Autumn", firstDate: "2030-09-07"}');
    expect(res.status).toBe(400);
    expect(json.error).toMatchObject({ code: 'invalid_input' });
    expect(await titled('Snack duty — Spring season')).toEqual(before);
    expect(await titled('Autumn')).toEqual([]);
    expect(await charged(ownerId)).toBe(0);
  });

  it.each([
    ['a title too short', { title: ' a ' }, 'title', { reason: 'title_too_short' }],
    [
      'a first date before the earliest year',
      { firstDate: '1850-01-01' },
      'firstDate',
      { reason: 'date_too_early' },
    ],
    [
      'a first date that has passed',
      { firstDate: '2001-01-06' },
      'firstDate',
      { reason: 'first_date_passed' },
    ],
    ['a first date that is no day', { firstDate: '2030-02-30' }, 'firstDate', undefined],
    [
      'a key it doesn’t take',
      { title: 'Next season', closesAt: '2030-09-01T00:00:00Z' },
      undefined,
      undefined,
    ],
  ])(
    'refuses %s with 400 and its reason, and charges nothing',
    async (_name, body, field, details) => {
      const { res, json } = await copy(sourceId, body);
      expect(res.status).toBe(400);
      expect(json.error).toMatchObject({ code: 'invalid_input' });
      if (field) expect(json.error?.field).toBe(field);
      expect(json.error?.details).toEqual(details);
      expect(await charged(ownerId)).toBe(0);
    },
  );

  it('refuses a viewer with 403 before copying anything or charging the quota', async () => {
    route.actor = viewer;
    const { res, json } = await copy(sourceId, { title: 'A viewer’s copy' });
    expect(res.status).toBe(403);
    expect(json.error?.code).toBe('forbidden');
    expect(await titled('A viewer’s copy')).toEqual([]);
    expect(await charged(viewerId)).toBe(0);
  });

  it('answers 401 to a visitor with no session', async () => {
    route.actor = undefined;
    const { res } = await copy(sourceId, { title: 'Nobody’s copy' });
    expect(res.status).toBe(401);
    expect(await titled('Nobody’s copy')).toEqual([]);
  });

  it('answers 404 for a signup that doesn’t exist or was deleted, and charges nothing', async () => {
    const gone = await createSignup(db, owner, workspaceId, { title: 'Gone soon' });
    if (!gone.ok) throw new Error(gone.error.message);
    expect((await deleteSignup(db, owner, gone.value.id)).ok).toBe(true);
    for (const id of [gone.value.id, makeId('sig')]) {
      const { res, json } = await copy(id, { title: 'From nothing' });
      expect(res.status).toBe(404);
      expect(json.error?.code).toBe('not_found');
    }
    expect(await titled('From nothing')).toEqual([]);
    expect(await charged(ownerId)).toBe(0);
  });

  it('answers 429 with Retry-After once the hour’s create quota is spent', async () => {
    const policy = RateLimits.signupCreatePerOrganizer;
    await chargeRateLimit(db, policy, ownerId, policy.max);
    const { res, json } = await copy(sourceId, { title: 'One too many' });
    expect(res.status).toBe(429);
    expect(json.error?.code).toBe('rate_limited');
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(await titled('One too many')).toEqual([]);
  });

  it('is linked from the signup’s own GET', async () => {
    const res = await GET(new NextRequest(`http://localhost/api/signups/${sourceId}`), {
      params: Promise.resolve({ id: sourceId }),
    });
    const json = (await res.json()) as Envelope;
    expect(json._links?.copy).toEqual({ href: `/api/signups/${sourceId}/copy`, method: 'POST' });
  });
});
