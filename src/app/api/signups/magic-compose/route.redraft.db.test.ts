import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { getDb } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { rateLimits } from '@/db/schema/rate-limits';
import { signups } from '@/db/schema/signups';
import { workspaces } from '@/db/schema/workspaces';
import { serviceError } from '@/lib/errors';
import { makeId } from '@/lib/ids';
import type { DraftWarning } from '@/lib/magic-compose/draft-warnings';
import { MAGIC_COMPOSE_BUCKET } from '@/lib/magic-compose/limits';
import type { FollowUp } from '@/lib/magic-compose/questions';
import type { Actor } from '@/lib/policy';
import { chargeRateLimit, RateLimits } from '@/lib/rate-limit';
import { err, ok } from '@/lib/result';
import { createSignup, updateSignup } from '@/services/signups';
import { POST } from './route';

// A second try from a draft's banner, through the real route: the session and
// the model are stubbed, and a test can make saving the new draft fail; the
// quota, the signups and their rows are real.

const session = vi.hoisted(() => ({
  actor: { kind: 'anonymous' } as Actor,
  workspaceId: '',
}));
vi.mock('@/auth/session', async () => {
  const { sessionOf } = await import('@/auth/testing/session');
  return {
    getOrganizerSession: async () =>
      sessionOf(session.actor as Actor | undefined, {
        defaultWorkspaceId: session.workspaceId,
        locale: null,
      }),
  };
});
vi.mock('@/lib/env', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/env')>()),
  magicComposeEnabled: () => true,
}));

const llm = vi.hoisted(() => ({ replies: [] as unknown[] }));
vi.mock('@/lib/magic-compose/llm-client', () => ({
  defaultLlmClient: () => ({
    async generateDraft() {
      return llm.replies.shift() ?? err({ code: 'upstream', message: 'no reply queued' });
    },
  }),
}));

const save = vi.hoisted(() => ({ fails: false }));
vi.mock('@/lib/magic-compose/persist', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/magic-compose/persist')>();
  return {
    ...real,
    persistDraft: async (...args: Parameters<typeof real.persistDraft>) => {
      if (!save.fails) return real.persistDraft(...args);
      const { err: failed } = await import('@/lib/result');
      return failed(serviceError('internal', 'could not save'));
    },
  };
});

// And replacing the first draft can be made to throw, as a dropped connection
// would.
const replace = vi.hoisted(() => ({ throws: false }));
vi.mock('@/services/signups', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/services/signups')>();
  return {
    ...real,
    replaceDraft: async (...args: Parameters<typeof real.replaceDraft>) => {
      if (replace.throws) throw new Error('connection lost');
      return real.replaceDraft(...args);
    },
  };
});

const DRAFT = {
  title: 'Bake sale',
  description: 'Saturday morning in the school hall.',
  fields: [{ ref: 'job', label: 'Job', fieldType: 'text' }],
  slots: [
    { values: { job: 'Bake something to sell' }, capacity: null },
    { values: { job: 'Staff the table' }, capacity: 2 },
  ],
};

const QUESTIONS = {
  questions: {
    topics: ['what', 'when'],
    whatOptions: ['Bake something to sell', 'Staff the table'],
  },
};

const ANSWERS: FollowUp = {
  what: { picked: ['Staff the table'], added: [] },
  when: { kind: 'not_decided' },
};

let organizerId: string;
let colleagueId: string;
let workspaceId: string;
let colleague: Actor;

beforeEach(async () => {
  llm.replies = [];
  save.fails = false;
  replace.throws = false;
  const db = getDb();
  organizerId = makeId('org');
  colleagueId = makeId('org');
  workspaceId = makeId('ws');
  const slug = `mcr-${workspaceId.slice(-8).toLowerCase()}`;
  await db.transaction(async (tx) => {
    await tx.insert(organizers).values([
      { id: organizerId, email: `${slug}@example.test` },
      { id: colleagueId, email: `colleague-${slug}@example.test` },
    ]);
    await tx.insert(workspaces).values({
      id: workspaceId,
      slug,
      name: 'Magic Compose Redraft Test',
      type: 'team',
      plan: 'free',
    });
    await tx.insert(workspaceMembers).values([
      { id: makeId('mem'), workspaceId, organizerId, role: 'owner', status: 'active' },
      {
        id: makeId('mem'),
        workspaceId,
        organizerId: colleagueId,
        role: 'editor',
        status: 'active',
      },
    ]);
  });
  const organizer = (id: string, role: 'owner' | 'editor'): Actor => ({
    kind: 'organizer',
    id,
    email: `${id}@example.test`,
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: role },
  });
  session.actor = organizer(organizerId, 'owner');
  session.workspaceId = workspaceId;
  colleague = organizer(colleagueId, 'editor');
});

afterEach(async () => {
  const db = getDb();
  await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
  await db.delete(organizers).where(inArray(organizers.id, [organizerId, colleagueId]));
  await db
    .delete(rateLimits)
    .where(and(eq(rateLimits.bucket, MAGIC_COMPOSE_BUCKET), eq(rateLimits.subject, organizerId)));
});

interface Reply {
  status: number;
  data?: {
    id: string;
    warnings: string[];
    codedWarnings: DraftWarning[];
    replaced?: { id: string; deleted: boolean };
    questions?: unknown;
  };
  error?: { code: string; field?: string; details?: { reason?: string } };
}

async function compose(body: unknown): Promise<Reply> {
  const res = await POST(
    new NextRequest('http://localhost/api/signups/magic-compose', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, ...((await res.json()) as Omit<Reply, 'status'>) };
}

/** A first draft, as an earlier call made it. */
async function firstDraft(): Promise<string> {
  llm.replies = [ok(DRAFT)];
  const made = await compose({ prompt: 'Bake sale' });
  expect(made.status).toBe(200);
  return made.data!.id;
}

async function isDeleted(id: string): Promise<boolean> {
  const [row] = await getDb().select().from(signups).where(eq(signups.id, id));
  return row!.deletedAt !== null;
}

async function payloadOf(id: string, eventType: 'signup.created' | 'signup.deleted') {
  const [row] = await getDb()
    .select({ payload: activity.payload })
    .from(activity)
    .where(and(eq(activity.signupId, id), eq(activity.eventType, eventType)));
  return row?.payload as Record<string, unknown> | undefined;
}

/** The workspace's Magic Compose rows that describe no signup, oldest first. */
async function composeRows() {
  return getDb()
    .select({ eventType: activity.eventType, payload: activity.payload })
    .from(activity)
    .where(
      and(
        eq(activity.workspaceId, workspaceId),
        inArray(activity.eventType, [
          'magic_compose.failed',
          'magic_compose.asked',
          'magic_compose.answered',
        ]),
      ),
    )
    .orderBy(activity.occurredAt);
}

async function quotaUsed(): Promise<number> {
  const rows = await getDb()
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(and(eq(rateLimits.bucket, MAGIC_COMPOSE_BUCKET), eq(rateLimits.subject, organizerId)));
  return rows.reduce((sum, r) => sum + r.count, 0);
}

describe('POST /api/signups/magic-compose with replaces (db)', () => {
  it('makes the new draft, records what it replaces, and deletes the first', async () => {
    const first = await firstDraft();
    llm.replies = [ok(DRAFT)];
    const r = await compose({ prompt: 'Bake sale, two tables', replaces: first });
    expect(r.status).toBe(200);
    expect(r.data!.replaced).toEqual({ id: first, deleted: true });
    expect(r.data!.codedWarnings).toEqual([]);
    expect(await isDeleted(first)).toBe(true);
    expect(await isDeleted(r.data!.id)).toBe(false);
    expect(await payloadOf(r.data!.id, 'signup.created')).toMatchObject({
      templateId: 'magic-compose',
      redraftOf: first,
    });
    expect(await payloadOf(first, 'signup.deleted')).toEqual({
      status: 'draft',
      replacedBy: r.data!.id,
    });
  });

  it('deletes the first once a second try’s answers make the new draft', async () => {
    const first = await firstDraft();
    llm.replies = [ok(QUESTIONS), ok(DRAFT)];
    const asked = await compose({ prompt: 'Bake sale', replaces: first });
    expect(asked.data!.questions).toBeDefined();
    expect(await isDeleted(first)).toBe(false);
    const r = await compose({ prompt: 'Bake sale', followUp: ANSWERS, replaces: first });
    expect(r.data!.replaced).toEqual({ id: first, deleted: true });
    expect(await isDeleted(first)).toBe(true);
    expect((await composeRows()).map((row) => [row.eventType, row.payload])).toEqual([
      ['magic_compose.asked', expect.objectContaining({ redraft: true })],
      ['magic_compose.answered', expect.objectContaining({ redraft: true })],
    ]);
  });

  it('keeps a first draft that was changed, and says so in the reply', async () => {
    const first = await firstDraft();
    expect((await updateSignup(getDb(), session.actor, first, { title: 'Mine now' })).ok).toBe(
      true,
    );
    llm.replies = [ok(DRAFT)];
    const r = await compose({ prompt: 'Bake sale', replaces: first });
    expect(r.status).toBe(200);
    expect(r.data!.replaced).toEqual({ id: first, deleted: false });
    expect(r.data!.codedWarnings).toEqual([{ code: 'earlier_draft_kept' }]);
    expect(r.data!.warnings).toEqual([
      "Your earlier draft had been changed, so we kept it. It's still on Your signups.",
    ]);
    expect(await isDeleted(first)).toBe(false);
    expect(await payloadOf(r.data!.id, 'signup.created')).toMatchObject({ redraftOf: first });
  });

  it('answers with the new draft, and keeps the first, when replacing it throws', async () => {
    const first = await firstDraft();
    replace.throws = true;
    llm.replies = [ok(DRAFT)];
    const r = await compose({ prompt: 'Bake sale', replaces: first });
    expect(r.status).toBe(200);
    expect(r.data!.replaced).toEqual({ id: first, deleted: false });
    expect(r.data!.codedWarnings).toEqual([]);
    expect(await isDeleted(first)).toBe(false);
    expect(await isDeleted(r.data!.id)).toBe(false);
    expect(await payloadOf(r.data!.id, 'signup.created')).toMatchObject({ redraftOf: first });
  });

  describe('deletes nothing when no new draft is made', () => {
    it('for questions', async () => {
      const first = await firstDraft();
      llm.replies = [ok(QUESTIONS)];
      const r = await compose({ prompt: 'Bake sale', replaces: first });
      expect(r.data!.questions).toBeDefined();
      expect(r.data).not.toHaveProperty('replaced');
      expect(await isDeleted(first)).toBe(false);
    });

    it('for a refusal, recorded as a redraft', async () => {
      const first = await firstDraft();
      llm.replies = [ok({ refusalReason: 'That asks for personal data.' })];
      const r = await compose({ prompt: 'Collect ID numbers', replaces: first });
      expect(r.error).toMatchObject({ code: 'invalid_input', details: { reason: 'refusal' } });
      expect(await isDeleted(first)).toBe(false);
      expect((await composeRows()).map((row) => row.payload)).toEqual([
        { code: 'refusal', redraft: true },
      ]);
    });

    it('for the hourly limit', async () => {
      const first = await firstDraft();
      const policy = RateLimits.magicComposePerOrganizer;
      await chargeRateLimit(getDb(), policy, organizerId, policy.max);
      llm.replies = [ok(DRAFT)];
      const r = await compose({ prompt: 'Bake sale', replaces: first });
      expect(r.status).toBe(429);
      expect(await isDeleted(first)).toBe(false);
      expect((await composeRows()).map((row) => row.payload)).toEqual([
        { code: 'over_limit', redraft: true },
      ]);
    });

    it('for a new draft that could not be saved', async () => {
      const first = await firstDraft();
      save.fails = true;
      llm.replies = [ok(DRAFT)];
      const r = await compose({ prompt: 'Bake sale', replaces: first });
      expect(r.status).toBe(500);
      expect(await isDeleted(first)).toBe(false);
      expect((await composeRows()).map((row) => row.payload)).toEqual([
        { code: 'not_saved', redraft: true },
      ]);
    });
  });

  it('refuses a malformed replaces before the hour’s drafts are charged', async () => {
    for (const replaces of ['', 'slot_abc', 'sig_a b', 42, ['sig_abc'], null]) {
      llm.replies = [ok(DRAFT)];
      const r = await compose({ prompt: 'Bake sale', replaces });
      expect(r.status, JSON.stringify(replaces)).toBe(400);
      expect(r.error, JSON.stringify(replaces)).toMatchObject({
        code: 'invalid_input',
        field: 'replaces',
      });
    }
    expect(await quotaUsed()).toBe(0);
    expect(await composeRows()).toEqual([]);
  });

  it('deletes nothing, and records no redraftOf, for an id that isn’t one of this organizer’s signups here', async () => {
    const made = await createSignup(
      getDb(),
      colleague,
      workspaceId,
      { title: 'Their bake sale' },
      { template: { id: 'magic-compose', fields: [], slots: [] } },
    );
    if (!made.ok) throw new Error(made.error.message);
    const theirs = made.value.id;
    for (const replaces of [theirs, makeId('sig')]) {
      llm.replies = [ok(DRAFT)];
      const r = await compose({ prompt: 'Bake sale', replaces });
      expect(r.status, replaces).toBe(200);
      expect(r.data!.replaced, replaces).toEqual({ id: replaces, deleted: false });
      expect(r.data!.codedWarnings, replaces).toEqual([]);
      expect(await payloadOf(r.data!.id, 'signup.created'), replaces).not.toHaveProperty(
        'redraftOf',
      );
    }
    expect(await isDeleted(theirs)).toBe(false);
  });
});
