import { and, asc, eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { commitments } from '@/db/schema/commitments';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { rateLimits } from '@/db/schema/rate-limits';
import { signups } from '@/db/schema/signups';
import { workspaces } from '@/db/schema/workspaces';
import { OTHER_LANGUAGE, OTHER_LOCALE } from '@/i18n/testing/locales';
import { ship, shipOnlyEnglish } from '@/i18n/testing/ship';
import { errorEnvelope } from '@/lib/api-response';
import { makeId } from '@/lib/ids';
import { chargeRateLimit, RateLimits } from '@/lib/rate-limit';
import { TITLE_MAX_LENGTH } from '@/lib/signup-limits';
import { DESCRIPTION_MAX_LENGTH } from '@/schemas/signups';
import { commitToSlot } from '@/services/commitments';
import { copySignup } from '@/services/copy-signup';
import {
  createSignup,
  deleteSignup,
  getPublicSignup,
  publishSignup,
  updateSignup,
} from '@/services/signups';
import type { ToolContext } from './context';
import { connectTestClient } from './testing/client';
import { contextForOrganizer } from './testing/context';
import { signupLinks } from './links';
import { TOOLS } from './tools';

// The instance's DEFAULT_LOCALE as each test sets it: getEnv() parses the
// environment once.
const instance = vi.hoisted(() => ({ defaultLocale: undefined as string | undefined }));
vi.mock('@/i18n/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/server')>()),
  instanceDefaultLocale: () => instance.defaultLocale,
}));

// Lets a test make the insert of a failed call's row fail. Every other
// activity row goes through the real recordActivity.
const failedCallInsert = vi.hoisted(() => ({ fails: false }));
vi.mock('@/lib/activity', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/activity')>();
  return {
    ...actual,
    recordActivity: async (...args: Parameters<typeof actual.recordActivity>) => {
      if (failedCallInsert.fails && args[1].eventType === 'mcp.call_failed') {
        throw new Error('activity insert failed');
      }
      return actual.recordActivity(...args);
    },
  };
});

const db = getDb();
const CLIENT = 'https://assistant.example/oauth/metadata.json';
let organizerId: string;
let workspaceId: string;
let ctx: ToolContext;
let viewerId: string;
let viewerCtx: ToolContext;

beforeAll(async () => {
  organizerId = makeId('org');
  workspaceId = makeId('ws');
  await db.insert(organizers).values({
    id: organizerId,
    email: `${organizerId}@example.com`,
    defaultWorkspaceId: workspaceId,
  });
  await db.insert(workspaces).values({
    id: workspaceId,
    slug: organizerId.toLowerCase(),
    name: 'Tools',
    type: 'personal',
    plan: 'free',
  });
  await db.insert(workspaceMembers).values({
    id: makeId('mem'),
    workspaceId,
    organizerId,
    role: 'owner',
    status: 'active',
  });
  ctx = await contextForOrganizer(db, organizerId, CLIENT);

  viewerId = makeId('org');
  await db.insert(organizers).values({
    id: viewerId,
    email: `${viewerId}@example.com`,
    defaultWorkspaceId: workspaceId,
  });
  await db.insert(workspaceMembers).values({
    id: makeId('mem'),
    workspaceId,
    organizerId: viewerId,
    role: 'viewer',
    status: 'active',
  });
  viewerCtx = await contextForOrganizer(db, viewerId, CLIENT);
});

/**
 * The `mcp.call_failed` rows and cap counters of this file's organizers. The
 * rows carry no signup or workspace, so no delete below cascades them away.
 */
async function clearFailedCalls() {
  const actors = [organizerId, viewerId];
  await db
    .delete(activity)
    .where(and(eq(activity.eventType, 'mcp.call_failed'), inArray(activity.actorId, actors)));
  await db
    .delete(rateLimits)
    .where(
      and(
        eq(rateLimits.bucket, RateLimits.mcpFailedCallsPerOrganizer.bucket),
        inArray(rateLimits.subject, actors),
      ),
    );
}

afterAll(async () => {
  await clearFailedCalls();
  await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
  await db.delete(organizers).where(eq(organizers.id, organizerId));
  await db.delete(organizers).where(eq(organizers.id, viewerId));
});

describe('read tools on Postgres', () => {
  it('get_signup filled counts agree with the public page and never leak participants', async () => {
    const created = await createSignup(db, ctx.actor, workspaceId, { title: 'Snack rota' });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    await publishSignup(db, ctx.actor, created.value.id);
    const pub = await getPublicSignup(db, created.value.slug);
    expect(pub.ok).toBe(true);
    if (!pub.ok) return;
    const slotId = pub.value.slots[0]!.id;
    const commit = await commitToSlot(db, slotId, { name: 'Pat', email: 'pat@example.com' });
    expect(commit.ok, JSON.stringify(commit)).toBe(true);

    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'get_signup',
      arguments: { signupId: created.value.id },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    const body = r.structuredContent as { slots: { id: string; filled: number }[] };
    const again = await getPublicSignup(db, created.value.slug);
    expect(body.slots[0]).toMatchObject({
      id: slotId,
      filled: again.ok ? again.value.committedBySlot[slotId] : -1,
    });
    expect(body.slots[0]!.filled).toBe(1);
    expect(JSON.stringify(body)).not.toContain('pat@example.com');
    expect(JSON.stringify(body)).not.toContain('Pat');
  });

  it('list_signups returns the summary shape, without the description, settings or tags', async () => {
    const created = await createSignup(db, ctx.actor, workspaceId, {
      title: 'Long description',
      description: 'x'.repeat(DESCRIPTION_MAX_LENGTH),
      tags: ['school'],
    });
    if (!created.ok) throw new Error(JSON.stringify(created.error));
    const row = created.value;

    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({ name: 'list_signups', arguments: {} });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    const listed = (r.structuredContent as { signups: { id: string }[] }).signups;
    // Same keys in the same order as when the list read whole rows.
    expect(JSON.stringify(listed.find((s) => s.id === row.id))).toBe(
      JSON.stringify({
        id: row.id,
        slug: row.slug,
        title: row.title,
        status: row.status,
        closesAt: null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        links: signupLinks(row),
      }),
    );
  });

  it('list_signups sees the workspace and a foreign workspace is forbidden', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const mine = await client.callTool({ name: 'list_signups', arguments: {} });
    expect((mine.structuredContent as { signups: unknown[] }).signups.length).toBeGreaterThan(0);
    const other = await client.callTool({
      name: 'list_signups',
      arguments: { workspaceId: makeId('ws') },
    });
    expect(other.isError).toBe(true);
    expect((other.structuredContent as { error: { code: string } }).error.code).toBe('forbidden');
  });
});

describe('signup write tools on Postgres', () => {
  it('create_signup writes signup, fields, slots, and an attributed activity row in one call', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Saturday snacks',
        fields: [
          { ref: 'date', label: 'Date', fieldType: 'date' },
          { ref: 'what', label: 'What', fieldType: 'text' },
        ],
        slots: [
          { values: { date: '2026-10-03', what: 'Fruit' }, capacity: 2 },
          { values: { date: '2026-10-10', what: 'Crackers' }, capacity: 2 },
        ],
      },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    const body = r.structuredContent as {
      signup: { id: string };
      fields: { id: string; ref: string }[];
      slots: { id: string; values: Record<string, unknown>; filled: number }[];
    };
    expect(body).not.toHaveProperty('summary');
    expect(body.fields.map((f) => f.ref)).toEqual(['date', 'what']);
    expect(body.slots.map((s) => s.values.what)).toEqual(['Fruit', 'Crackers']);
    expect(body.slots.every((s) => s.id.startsWith('slot_') && s.filled === 0)).toBe(true);
    // Same ids, same order, same shape as a read straight afterwards.
    const detail = await client.callTool({
      name: 'get_signup',
      arguments: { signupId: body.signup.id },
    });
    const d = detail.structuredContent as { fields: unknown[]; slots: unknown[] };
    expect(d.fields).toEqual(body.fields);
    expect(d.slots).toEqual(body.slots);
    const [act] = await db
      .select()
      .from(activity)
      .where(and(eq(activity.signupId, body.signup.id), eq(activity.eventType, 'signup.created')));
    expect(act?.payload).toMatchObject({ templateId: 'mcp', viaClientId: CLIENT });
  });

  it('a viewer can read but not write', async () => {
    const client = await connectTestClient(viewerCtx, TOOLS);
    const list = await client.callTool({ name: 'list_signups', arguments: {} });
    expect(list.isError, JSON.stringify(list.structuredContent)).toBeFalsy();
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Nope nope',
        fields: [{ ref: 'a', label: 'A', fieldType: 'text' }],
        slots: [{}],
      },
    });
    expect(r.isError).toBe(true);
    expect((r.structuredContent as { error: { code: string } }).error.code).toBe('forbidden');
  });

  it('publish, close and reopen, and a second publish or reopen is a conflict', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const created = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Lifecycle',
        fields: [{ ref: 'a', label: 'A', fieldType: 'text' }],
        slots: [{ values: { a: 'x' } }],
      },
    });
    const id = (created.structuredContent as { signup: { id: string } }).signup.id;
    const published = await client.callTool({
      name: 'publish_signup',
      arguments: { signupId: id },
    });
    expect((published.structuredContent as { signup: { status: string } }).signup.status).toBe(
      'open',
    );
    const again = await client.callTool({ name: 'publish_signup', arguments: { signupId: id } });
    expect((again.structuredContent as { error: { code: string } }).error.code).toBe('conflict');
    const closed = await client.callTool({ name: 'close_signup', arguments: { signupId: id } });
    expect((closed.structuredContent as { signup: { status: string } }).signup.status).toBe(
      'closed',
    );
    const reopened = await client.callTool({ name: 'reopen_signup', arguments: { signupId: id } });
    expect((reopened.structuredContent as { signup: { status: string } }).signup.status).toBe(
      'open',
    );
    const twice = await client.callTool({ name: 'reopen_signup', arguments: { signupId: id } });
    expect((twice.structuredContent as { error: { code: string } }).error.code).toBe('conflict');
  });

  it('create_signup refuses a value that does not fit and writes nothing', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const before = (await client.callTool({ name: 'list_signups', arguments: {} }))
      .structuredContent as { signups: unknown[] };
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Bad date',
        fields: [{ ref: 'date', label: 'Date', fieldType: 'date' }],
        slots: [{ values: { date: '3 October' } }],
      },
    });
    expect((r.structuredContent as { error: { code: string } }).error.code).toBe('invalid_input');
    const after = (await client.callTool({ name: 'list_signups', arguments: {} }))
      .structuredContent as { signups: unknown[] };
    expect(after.signups).toHaveLength(before.signups.length);
  });

  it('create_signup refuses a field with no value in any slot and writes nothing', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const before = (await client.callTool({ name: 'list_signups', arguments: {} }))
      .structuredContent as { signups: unknown[] };
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Snack rota',
        fields: [
          { ref: 'item', label: 'Item', fieldType: 'text' },
          { ref: 'parent-name', label: 'Parent name', fieldType: 'text' },
        ],
        slots: [
          { values: { item: 'Juice', 'parent-name': '' } },
          { values: { item: 'Fruit', 'parent-name': null } },
          { values: { item: 'Cake' } },
        ],
      },
    });
    expect(r.isError).toBe(true);
    const error = (r.structuredContent as { error: { code: string; suggestion: string } }).error;
    expect(error.code).toBe('invalid_input');
    expect(error.suggestion).toContain('field "parent-name" has no value in any slot');
    expect(error.suggestion).not.toContain('"item"');
    const after = (await client.callTool({ name: 'list_signups', arguments: {} }))
      .structuredContent as { signups: unknown[] };
    expect(after.signups).toHaveLength(before.signups.length);
  });

  it('create_signup keeps a field that has a value in at least one slot', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Snack rota partly noted',
        fields: [
          { ref: 'item', label: 'Item', fieldType: 'text' },
          { ref: 'note', label: 'Note', fieldType: 'text' },
        ],
        slots: [{ values: { item: 'Juice', note: 'No nuts' } }, { values: { item: 'Fruit' } }],
      },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    const fields = (r.structuredContent as { fields: Array<{ ref: string }> }).fields;
    expect(fields.map((f) => f.ref)).toEqual(['item', 'note']);
  });

  it('create_signup reports a field whose every value has the wrong format once, as a format problem', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Bad dates only',
        fields: [{ ref: 'date', label: 'Date', fieldType: 'date' }],
        slots: [{ values: { date: '3 October' } }, { values: { date: '4 October' } }],
      },
    });
    const error = (r.structuredContent as { error: { code: string; suggestion: string } }).error;
    expect(error.code).toBe('invalid_input');
    expect(error.suggestion).toContain(
      '"date" must be a real ISO date like 2026-10-03, in 1900 or later',
    );
    expect(error.suggestion).not.toContain('no value in any slot');
  });

  it('create_signup refuses a text value with a NUL character as a format problem, naming the slot', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Snacks with a stray NUL',
        fields: [{ ref: 'item', label: 'Item', fieldType: 'text' }],
        slots: [{ values: { item: 'Cookies\u0000' } }, { values: { item: 'Pie' } }],
      },
    });
    const error = (r.structuredContent as { error: { code: string; suggestion: string } }).error;
    expect(error.code).toBe('invalid_input');
    expect(error.suggestion).toContain('slot 1 "item" must be text with no NUL characters');
  });

  it('create_signup takes a time with its end, as its description says, and get_signup shows it', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Shifts with an end',
        fields: [
          { ref: 'date', label: 'Date', fieldType: 'date' },
          { ref: 'time', label: 'Time', fieldType: 'time' },
        ],
        slots: [
          { values: { date: '2030-05-04', time: '09:00-12:00' } },
          { values: { date: '2030-05-04', time: '22:00-02:00' } },
          { values: { date: '2030-05-04', time: '14:00' } },
        ],
      },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    const id = (r.structuredContent as { signup: { id: string } }).signup.id;
    const detail = await client.callTool({ name: 'get_signup', arguments: { signupId: id } });
    const shown = (detail.structuredContent as { slots: { values: { time?: string } }[] }).slots;
    expect(shown.map((s) => s.values.time)).toEqual(['09:00-12:00', '22:00-02:00', '14:00']);
  });

  it('create_signup refuses a time whose end is not a time, saying what a time looks like', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'A bad end',
        fields: [{ ref: 'time', label: 'Time', fieldType: 'time' }],
        slots: [{ values: { time: '09:00-noon' } }],
      },
    });
    const error = (r.structuredContent as { error: { code: string; suggestion: string } }).error;
    expect(error.code).toBe('invalid_input');
    expect(error.suggestion).toContain('09:00-12:00');
  });

  it('a deleted signup reports deleted, deletes idempotently, and cannot be updated or published', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const created = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Gone soon',
        fields: [{ ref: 'a', label: 'A', fieldType: 'text' }],
        slots: [{ values: { a: 'x' } }],
      },
    });
    const id = (created.structuredContent as { signup: { id: string } }).signup.id;
    const deleted = await client.callTool({ name: 'delete_signup', arguments: { signupId: id } });
    const first = deleted.structuredContent as { deleted: boolean; deletedAt: string };
    expect(first.deleted).toBe(true);
    expect(first.deletedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // Deleting again is idempotent: still deleted, and still the first delete's instant.
    const again = await client.callTool({ name: 'delete_signup', arguments: { signupId: id } });
    const second = again.structuredContent as { deleted: boolean; deletedAt: string };
    expect(second.deleted).toBe(true);
    expect(second.deletedAt).toBe(first.deletedAt);
    const upd = await client.callTool({
      name: 'update_signup',
      arguments: { signupId: id, title: 'Renamed' },
    });
    expect((upd.structuredContent as { error: { code: string } }).error.code).toBe('not_found');
    const pub = await client.callTool({ name: 'publish_signup', arguments: { signupId: id } });
    expect((pub.structuredContent as { error: { code: string } }).error.code).toBe('not_found');
  });

  it("update_signup on a draft returns links.public with the new title's address", async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const created = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Bake sail',
        fields: [{ ref: 'a', label: 'A', fieldType: 'text' }],
        slots: [{ values: { a: 'x' } }],
      },
    });
    const before = (created.structuredContent as { signup: { id: string; slug: string } }).signup;
    const upd = await client.callTool({
      name: 'update_signup',
      arguments: { signupId: before.id, title: 'Bake sale' },
    });
    expect(upd.isError, JSON.stringify(upd.structuredContent)).toBeFalsy();
    const after = upd.structuredContent as { signup: { slug: string }; links: { public: string } };
    expect(after.signup.slug).toMatch(/^bake-sale-[0-9a-z]{5}$/);
    expect(after.signup.slug).not.toBe(before.slug);
    expect(after.links.public).toMatch(new RegExp(`/s/${after.signup.slug}$`));
  });

  it('create_signup and update_signup refuse a title too short with the REST API’s error, reason included', async () => {
    // The tool's own input parse sees the title before the service does, so
    // the reason has to come from there too.
    const client = await connectTestClient(ctx, TOOLS);
    const restCreate = await createSignup(db, ctx.actor, workspaceId, { title: ' a ' });
    if (restCreate.ok) throw new Error('createSignup took a one-letter title');
    expect(restCreate.error.details).toEqual({ reason: 'title_too_short' });
    const created = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: ' a ',
        fields: [{ ref: 'a', label: 'A', fieldType: 'text' }],
        slots: [{ values: { a: 'x' } }],
      },
    });
    expect(created.isError).toBe(true);
    expect(created.structuredContent).toEqual(errorEnvelope(restCreate.error));

    const draft = await createSignup(db, ctx.actor, workspaceId, { title: 'Title reasons' });
    if (!draft.ok) throw new Error(JSON.stringify(draft.error));
    const signupId = draft.value.id;
    const reasons: unknown[] = [];
    for (const title of [' a ', 'x'.repeat(TITLE_MAX_LENGTH + 1)]) {
      const rest = await updateSignup(db, ctx.actor, signupId, { title });
      if (rest.ok) throw new Error(`updateSignup took the title ${JSON.stringify(title)}`);
      reasons.push(rest.error.details?.reason);
      const updated = await client.callTool({
        name: 'update_signup',
        arguments: { signupId, title },
      });
      expect(updated.isError).toBe(true);
      expect(updated.structuredContent).toEqual(errorEnvelope(rest.error));
    }
    // Only the short title names a reason, on either path.
    expect(reasons).toEqual(['title_too_short', undefined]);
  });

  it('update_signup changes one setting and keeps the rest', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const created = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Settings merge',
        fields: [{ ref: 'day', label: 'Day', fieldType: 'enum', choices: ['Sat', 'Sun'] }],
        slots: [{ values: { day: 'Sat' } }, { values: { day: 'Sat' } }, { values: { day: 'Sun' } }],
        groupBy: 'day',
      },
    });
    const c = created.structuredContent as {
      signup: { id: string; settings: Record<string, unknown> };
    };
    expect(c.signup.settings.groupByFieldRefs).toEqual(['day']);
    const updated = await client.callTool({
      name: 'update_signup',
      arguments: { signupId: c.signup.id, settings: { sendReminders: false } },
    });
    expect(updated.isError, JSON.stringify(updated.structuredContent)).toBeFalsy();
    const u = updated.structuredContent as { signup: { settings: Record<string, unknown> } };
    expect(u.signup.settings).toMatchObject({ sendReminders: false, groupByFieldRefs: ['day'] });

    // A group-by that names no field is refused, and the one stored stays (#516).
    const badGroup = await client.callTool({
      name: 'update_signup',
      arguments: { signupId: c.signup.id, settings: { groupByFieldRefs: ['nope'] } },
    });
    expect(badGroup.isError).toBe(true);
    expect((badGroup.structuredContent as { error: { code: string } }).error.code).toBe(
      'invalid_input',
    );
    const [grouped] = await db
      .select({ settings: signups.settings })
      .from(signups)
      .where(eq(signups.id, c.signup.id));
    expect(grouped?.settings).toMatchObject({ groupByFieldRefs: ['day'] });

    // A closing time can be set, then cleared with null, leaving the settings alone.
    const closing = await client.callTool({
      name: 'update_signup',
      arguments: { signupId: c.signup.id, closesAt: '2026-12-01T00:00:00.000Z' },
    });
    expect(
      (closing.structuredContent as { signup: { closesAt: string | null } }).signup.closesAt,
    ).toBe('2026-12-01T00:00:00.000Z');
    const cleared = await client.callTool({
      name: 'update_signup',
      arguments: { signupId: c.signup.id, closesAt: null },
    });
    const cl = cleared.structuredContent as {
      signup: { settings: Record<string, unknown>; closesAt: string | null };
    };
    expect(cl.signup.settings).toMatchObject({ sendReminders: false, groupByFieldRefs: ['day'] });
    expect(cl.signup.closesAt).toBeNull();

    // requireEmail is shown with the default createSignup stored, and can be
    // turned off and on again.
    expect(cl.signup.settings).toMatchObject({ requireEmail: true });
    for (const requireEmail of [false, true]) {
      const set = await client.callTool({
        name: 'update_signup',
        arguments: { signupId: c.signup.id, settings: { requireEmail } },
      });
      expect(set.isError, JSON.stringify(set.structuredContent)).toBeFalsy();
      const s = set.structuredContent as { signup: { settings: Record<string, unknown> } };
      expect(s.signup.settings).toMatchObject({
        requireEmail,
        sendReminders: false,
        groupByFieldRefs: ['day'],
      });
      const [stored] = await db
        .select({ settings: signups.settings })
        .from(signups)
        .where(eq(signups.id, c.signup.id));
      expect(stored?.settings).toMatchObject({ requireEmail });
    }

    // Settings nothing reads are refused and nothing is stored, and the stored
    // defaults createSignup filled in for them are not shown.
    const [before] = await db
      .select({ settings: signups.settings })
      .from(signups)
      .where(eq(signups.id, c.signup.id));
    expect(before?.settings).toMatchObject({ allowNotes: true, showWhoSignedUp: true });
    for (const key of [
      'maxSpotsPerParticipant',
      'allowNotes',
      'showWhoSignedUp',
      'confirmationMessage',
    ]) {
      expect(cl.signup.settings, key).not.toHaveProperty(key);
    }
    for (const unread of [
      { maxSpotsPerParticipant: 2 },
      { allowNotes: false },
      { showWhoSignedUp: false },
      { confirmationMessage: 'See you there' },
    ]) {
      const refused = await client.callTool({
        name: 'update_signup',
        arguments: { signupId: c.signup.id, settings: { sendReminders: true, ...unread } },
      });
      expect(refused.isError, JSON.stringify(unread)).toBe(true);
      expect((refused.structuredContent as { error: { code: string } }).error.code).toBe(
        'invalid_input',
      );
    }
    const [after] = await db
      .select({ settings: signups.settings })
      .from(signups)
      .where(eq(signups.id, c.signup.id));
    expect(after?.settings).toEqual(before?.settings);
  });
});

describe('create_signup and the signup’s language on Postgres', () => {
  beforeEach(shipOnlyEnglish);

  afterEach(async () => {
    instance.defaultLocale = undefined;
    await db.update(organizers).set({ locale: null }).where(eq(organizers.id, organizerId));
  });

  /**
   * The context the route builds once the organizer has saved `saved`, so
   * `ctx.locale` comes from their row as it does for a real request.
   */
  async function contextSaving(saved: string | null) {
    await db.update(organizers).set({ locale: saved }).where(eq(organizers.id, organizerId));
    return contextForOrganizer(db, organizerId, CLIENT);
  }

  async function create(as: ToolContext, locale?: string) {
    const client = await connectTestClient(as, TOOLS);
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Snack rota',
        fields: [{ ref: 'what', label: 'What', fieldType: 'text' }],
        slots: [{ values: { what: 'Fruit' } }],
        ...(locale === undefined ? {} : { locale }),
      },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    const body = r.structuredContent as { signup: { id: string } };
    const [row] = await db
      .select({ settings: signups.settings })
      .from(signups)
      .where(eq(signups.id, body.signup.id));
    const [created] = await db
      .select({ payload: activity.payload })
      .from(activity)
      .where(and(eq(activity.signupId, body.signup.id), eq(activity.eventType, 'signup.created')));
    return {
      client,
      body,
      settings: row!.settings as Record<string, unknown>,
      telemetry: created!.payload as Record<string, unknown>,
    };
  }

  it('stores a language the assistant sends, records it as sent by the app, and answers as get_signup does', async () => {
    const { client, body, settings, telemetry } = await create(
      await contextSaving(OTHER_LOCALE),
      'en',
    );
    expect(settings).toMatchObject({ locale: 'en' });
    expect(telemetry).toEqual({
      templateId: 'mcp',
      fieldsAdded: 1,
      slotsAdded: 1,
      locale: 'en',
      localeSource: 'api',
      viaClientId: CLIENT,
    });
    const read = await client.callTool({
      name: 'get_signup',
      arguments: { signupId: body.signup.id },
    });
    expect(body.signup).toEqual((read.structuredContent as { signup: unknown }).signup);
    expect(body.signup).toMatchObject({ settings: { locale: 'en' } });
  });

  it('stores and records none without one while only English has shipped, whatever the organizer saved', async () => {
    for (const saved of [OTHER_LOCALE, 'en', null]) {
      instance.defaultLocale = 'en';
      const { settings, telemetry } = await create(await contextSaving(saved));
      expect(settings, String(saved)).not.toHaveProperty('locale');
      expect(telemetry, String(saved)).toEqual({
        templateId: 'mcp',
        fieldsAdded: 1,
        slotsAdded: 1,
        viaClientId: CLIENT,
      });
    }
  });

  describe(`once ${OTHER_LANGUAGE} has shipped to participants`, () => {
    beforeEach(() => ship('participant', ['en', OTHER_LOCALE]));

    it.each([
      { step: 'setting', saved: OTHER_LOCALE, instanceDefault: 'en', locale: OTHER_LOCALE },
      { step: 'instance', saved: null, instanceDefault: OTHER_LOCALE, locale: OTHER_LOCALE },
      // No browser step: an assistant has no browser of the organizer's to ask.
      { step: 'default', saved: null, instanceDefault: undefined, locale: 'en' },
    ])(
      'without one, takes the organizer’s language ($step)',
      async ({ step, saved, instanceDefault, locale }) => {
        instance.defaultLocale = instanceDefault;
        const { settings, telemetry } = await create(await contextSaving(saved));
        expect(settings).toMatchObject({ locale });
        expect(telemetry).toMatchObject({ locale, localeSource: step, viaClientId: CLIENT });
      },
    );

    it('stores the one the assistant sends over the organizer’s', async () => {
      const { settings, telemetry } = await create(await contextSaving(OTHER_LOCALE), 'en');
      expect(settings).toMatchObject({ locale: 'en' });
      expect(telemetry).toMatchObject({ locale: 'en', localeSource: 'api' });
    });
  });

  it('refuses a language that has not shipped, as the REST API does, and creates nothing', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const count = async () =>
      (
        await db
          .select({ id: signups.id })
          .from(signups)
          .where(eq(signups.workspaceId, workspaceId))
      ).length;
    const before = await count();
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Snack rota',
        fields: [{ ref: 'what', label: 'What', fieldType: 'text' }],
        slots: [{ values: { what: 'Fruit' } }],
        locale: OTHER_LOCALE,
      },
    });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toEqual({
      error: {
        code: 'invalid_input',
        message: 'locale must be a language OpenSignup offers for signups',
        field: 'locale',
        received: OTHER_LOCALE,
        suggestion: 'leave it out, or use one of: en',
      },
    });
    expect(await count()).toBe(before);
  });
});

describe('update_signup and the signup’s language on Postgres', () => {
  beforeEach(shipOnlyEnglish);

  async function createVia(client: Awaited<ReturnType<typeof connectTestClient>>) {
    const created = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Language rota',
        fields: [{ ref: 'what', label: 'What', fieldType: 'text' }],
        slots: [{ values: { what: 'Fruit' } }],
      },
    });
    expect(created.isError, JSON.stringify(created.structuredContent)).toBeFalsy();
    return (created.structuredContent as { signup: { id: string } }).signup.id;
  }
  async function stored(id: string) {
    const [row] = await db
      .select({ settings: signups.settings })
      .from(signups)
      .where(eq(signups.id, id));
    return row!.settings as Record<string, unknown>;
  }
  type Shown = { signup: { settings: Record<string, unknown>; title: string } };

  it('sets a shipped language, shows it back as get_signup does, and clears it on null', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const id = await createVia(client);
    expect(await stored(id)).not.toHaveProperty('locale');

    const set = await client.callTool({
      name: 'update_signup',
      arguments: { signupId: id, settings: { locale: 'en' } },
    });
    expect(set.isError, JSON.stringify(set.structuredContent)).toBeFalsy();
    expect((set.structuredContent as Shown).signup.settings).toMatchObject({ locale: 'en' });
    expect(await stored(id)).toMatchObject({ locale: 'en', sendReminders: true });
    const read = await client.callTool({ name: 'get_signup', arguments: { signupId: id } });
    expect((read.structuredContent as Shown).signup.settings).toMatchObject({ locale: 'en' });

    // As over REST: null clears it, and the signup is in the site's language again.
    const cleared = await client.callTool({
      name: 'update_signup',
      arguments: { signupId: id, settings: { locale: null } },
    });
    expect(cleared.isError, JSON.stringify(cleared.structuredContent)).toBeFalsy();
    expect((cleared.structuredContent as Shown).signup.settings).not.toHaveProperty('locale');
    expect(await stored(id)).not.toHaveProperty('locale');
    expect(await stored(id)).toMatchObject({ sendReminders: true });
  });

  it.each([OTHER_LOCALE, 'xx', '', 'EN', 'x'.repeat(36)])(
    'refuses %j as the REST API does, and leaves the stored language as it was',
    async (locale) => {
      const client = await connectTestClient(ctx, TOOLS);
      const id = await createVia(client);
      await client.callTool({
        name: 'update_signup',
        arguments: { signupId: id, settings: { locale: 'en' } },
      });
      const before = await stored(id);
      const r = await client.callTool({
        name: 'update_signup',
        arguments: { signupId: id, settings: { locale, sendReminders: false } },
      });
      expect(r.isError).toBe(true);
      expect(r.structuredContent).toEqual({
        error: {
          code: 'invalid_input',
          message: 'locale must be a language OpenSignup offers for signups',
          field: 'settings.locale',
          received: locale,
          suggestion: 'leave it out, or use one of: en',
        },
      });
      expect(await stored(id)).toEqual(before);
    },
  );

  // A language stored earlier that has since left the list (here one that
  // hasn't shipped, written straight to the row) is shown as stored, and
  // doesn't stop changes that don't send one.
  it('shows a stored language that has left the list, and an unrelated update keeps it', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const id = await createVia(client);
    await db
      .update(signups)
      .set({ settings: { ...(await stored(id)), locale: OTHER_LOCALE } })
      .where(eq(signups.id, id));

    const read = await client.callTool({ name: 'get_signup', arguments: { signupId: id } });
    expect((read.structuredContent as Shown).signup.settings).toMatchObject({
      locale: OTHER_LOCALE,
    });

    const settings = await client.callTool({
      name: 'update_signup',
      arguments: { signupId: id, settings: { sendReminders: false } },
    });
    expect(settings.isError, JSON.stringify(settings.structuredContent)).toBeFalsy();
    expect((settings.structuredContent as Shown).signup.settings).toMatchObject({
      sendReminders: false,
      locale: OTHER_LOCALE,
    });
    const title = await client.callTool({
      name: 'update_signup',
      arguments: { signupId: id, title: 'Language rota, renamed' },
    });
    expect(title.isError, JSON.stringify(title.structuredContent)).toBeFalsy();
    expect((title.structuredContent as Shown).signup.title).toBe('Language rota, renamed');
    expect(await stored(id)).toMatchObject({ sendReminders: false, locale: OTHER_LOCALE });
  });
});

describe('copy_signup on Postgres', () => {
  type Detail = {
    signup: { id: string; slug: string; title: string; status: string };
    fields: { id: string; ref: string }[];
    slots: {
      id: string;
      values: Record<string, unknown>;
      capacity: number | null;
      filled: number;
    }[];
    links: Record<string, string>;
  };

  /** Create-quota units the organizer has spent this hour. */
  async function quotaUsed(): Promise<number> {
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

  /** Last season's snack duty, published, with someone signed up for its first game. */
  async function lastSeason(client: Awaited<ReturnType<typeof connectTestClient>>) {
    const created = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Snack duty — Spring season',
        description: 'Bring it to the field by 8:45.',
        fields: [
          { ref: 'date', label: 'Date', fieldType: 'date' },
          { ref: 'time', label: 'Time', fieldType: 'time' },
          { ref: 'what', label: 'What', fieldType: 'text' },
        ],
        slots: [
          { values: { date: '2099-04-06', time: '09:00', what: 'Fruit' }, capacity: 2 },
          { values: { date: '2099-04-13', time: '09:00', what: 'Crackers' }, capacity: 1 },
        ],
        groupBy: 'date',
      },
    });
    expect(created.isError, JSON.stringify(created.structuredContent)).toBeFalsy();
    const body = created.structuredContent as Detail;
    await publishSignup(db, ctx.actor, body.signup.id);
    const signedUp = await commitToSlot(db, body.slots[0]!.id, {
      name: 'Pat Example',
      email: 'pat@example.com',
    });
    expect(signedUp.ok, JSON.stringify(signedUp)).toBe(true);
    return body;
  }

  it('makes a draft with the dates moved and nobody signed up, answers as get_signup does, and records the app', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const source = await lastSeason(client);
    const used = await quotaUsed();
    const r = await client.callTool({
      name: 'copy_signup',
      arguments: {
        signupId: source.signup.id,
        title: 'Snack duty — Autumn season',
        firstDate: '2099-09-07',
      },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    const body = r.structuredContent as Detail;
    expect(body.signup).toMatchObject({ title: 'Snack duty — Autumn season', status: 'draft' });
    expect(body.signup.id).not.toBe(source.signup.id);
    expect(body.fields.map((f) => f.ref)).toEqual(['date', 'time', 'what']);
    expect(
      body.slots.map(({ values, capacity, filled }) => ({ values, capacity, filled })),
    ).toEqual([
      { values: { date: '2099-09-07', time: '09:00', what: 'Fruit' }, capacity: 2, filled: 0 },
      { values: { date: '2099-09-14', time: '09:00', what: 'Crackers' }, capacity: 1, filled: 0 },
    ]);
    expect(body.links).toEqual(signupLinks(body.signup));
    // Same ids, same order, same shape as a read straight afterwards.
    const detail = await client.callTool({
      name: 'get_signup',
      arguments: { signupId: body.signup.id },
    });
    expect(detail.structuredContent).toEqual(body);
    // One unit of the create quota, charged by the service, not twice.
    expect(await quotaUsed()).toBe(used + 1);
    const [act] = await db
      .select({ payload: activity.payload })
      .from(activity)
      .where(and(eq(activity.signupId, body.signup.id), eq(activity.eventType, 'signup.created')));
    expect(act?.payload).toMatchObject({
      templateId: 'copy',
      copiedFrom: source.signup.id,
      shiftedDays: 154,
      viaClientId: CLIENT,
    });
    // The original keeps its status, its dates and the person on it.
    const original = await client.callTool({
      name: 'get_signup',
      arguments: { signupId: source.signup.id },
    });
    const kept = original.structuredContent as Detail;
    expect(kept.signup.status).toBe('open');
    expect(kept.slots.map((s) => [s.values.date, s.filled])).toEqual([
      ['2099-04-06', 1],
      ['2099-04-13', 0],
    ]);
  });

  it('refuses as the service does, reason included, and charges nothing', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const source = await lastSeason(client);
    const used = await quotaUsed();
    for (const asked of [
      { title: ' a ' },
      { firstDate: '1850-01-01' },
      { firstDate: '2001-01-06' },
    ]) {
      const direct = await copySignup(db, ctx.actor, source.signup.id, asked);
      if (direct.ok) throw new Error(`copySignup took ${JSON.stringify(asked)}`);
      const r = await client.callTool({
        name: 'copy_signup',
        arguments: { signupId: source.signup.id, ...asked },
      });
      expect(r.isError).toBe(true);
      expect(r.structuredContent).toEqual(errorEnvelope(direct.error));
    }

    const asViewer = await connectTestClient(viewerCtx, TOOLS);
    const viewer = await asViewer.callTool({
      name: 'copy_signup',
      arguments: { signupId: source.signup.id, title: 'A viewer’s copy' },
    });
    expect((viewer.structuredContent as { error: { code: string } }).error.code).toBe('forbidden');

    expect((await deleteSignup(db, ctx.actor, source.signup.id)).ok).toBe(true);
    const gone = await client.callTool({
      name: 'copy_signup',
      arguments: { signupId: source.signup.id, title: 'From a deleted one' },
    });
    expect((gone.structuredContent as { error: { code: string } }).error.code).toBe('not_found');

    expect(await quotaUsed()).toBe(used);
    const made = await db
      .select({ id: signups.id })
      .from(signups)
      .where(and(eq(signups.workspaceId, workspaceId), eq(signups.title, 'A viewer’s copy')));
    expect(made).toEqual([]);
  });
});

describe('field and slot tools on Postgres', () => {
  async function createVia(client: Awaited<ReturnType<typeof connectTestClient>>, title: string) {
    const created = await client.callTool({
      name: 'create_signup',
      arguments: {
        title,
        fields: [{ ref: 'what', label: 'What', fieldType: 'text' }],
        slots: [{ values: { what: 'Fruit' } }],
      },
    });
    expect(created.isError, JSON.stringify(created.structuredContent)).toBeFalsy();
    return (created.structuredContent as { signup: { id: string } }).signup.id;
  }

  it('add_field, add_slots, update_slot, delete_slot round-trip and get_signup follows', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const id = await createVia(client, 'Fields and slots');
    const f = await client.callTool({
      name: 'add_field',
      arguments: { signupId: id, ref: 'date', label: 'Date', fieldType: 'date' },
    });
    expect(f.isError, JSON.stringify(f.structuredContent)).toBeFalsy();
    const bad = await client.callTool({
      name: 'update_field',
      arguments: {
        fieldId: (f.structuredContent as { field: { id: string } }).field.id,
        fieldType: 'number',
        config: { fieldType: 'text', maxLength: 5 },
      },
    });
    expect((bad.structuredContent as { error: { code: string } }).error.code).toBe('invalid_input');
    const added = await client.callTool({
      name: 'add_slots',
      arguments: {
        signupId: id,
        rows: [
          { values: { what: 'Crackers', date: '2026-10-10' }, capacity: 3 },
          { values: { what: 'Juice' } },
        ],
      },
    });
    expect(added.isError, JSON.stringify(added.structuredContent)).toBeFalsy();
    const rows = (
      added.structuredContent as {
        slots: { id: string; capacity: number | null; sortOrder: number }[];
      }
    ).slots;
    // Appended after the template's slot 0, in order, and capacity defaults to 1.
    expect(rows.map((r) => r.sortOrder)).toEqual([1, 2]);
    expect(rows[1]!.capacity).toBe(1);
    const upd = await client.callTool({
      name: 'update_slot',
      arguments: { slotId: rows[0]!.id, capacity: 5 },
    });
    expect((upd.structuredContent as { slot: { capacity: number } }).slot.capacity).toBe(5);
    const del = await client.callTool({ name: 'delete_slot', arguments: { slotId: rows[0]!.id } });
    expect(del.structuredContent).toEqual({ deleted: true, commitmentsRemoved: 0 });
    const detail = await client.callTool({ name: 'get_signup', arguments: { signupId: id } });
    const d = detail.structuredContent as { slots: { sortOrder: number }[]; fields: unknown[] };
    expect(d.slots.map((s) => s.sortOrder)).toEqual([0, 2]);
    expect(d.fields).toHaveLength(2);
  });

  it('add_slots with beforeSlotId puts the new slot first, and get_signup agrees', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const created = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Insert before',
        fields: [{ ref: 'what', label: 'What', fieldType: 'text' }],
        slots: [{ values: { what: 'a' } }, { values: { what: 'b' } }, { values: { what: 'c' } }],
      },
    });
    expect(created.isError, JSON.stringify(created.structuredContent)).toBeFalsy();
    type Shown = { id: string; values: { what: string }; sortOrder: number };
    const c = created.structuredContent as { signup: { id: string }; slots: Shown[] };
    const added = await client.callTool({
      name: 'add_slots',
      arguments: {
        signupId: c.signup.id,
        beforeSlotId: c.slots[0]!.id,
        rows: [{ values: { what: 'new' } }],
      },
    });
    expect(added.isError, JSON.stringify(added.structuredContent)).toBeFalsy();
    expect((added.structuredContent as { slots: Shown[] }).slots[0]!.sortOrder).toBe(0);
    const detail = await client.callTool({
      name: 'get_signup',
      arguments: { signupId: c.signup.id },
    });
    const d = detail.structuredContent as { slots: Shown[] };
    expect(d.slots.map((s) => s.values.what)).toEqual(['new', 'a', 'b', 'c']);
    expect(d.slots.map((s) => s.sortOrder)).toEqual([0, 1, 2, 3]);
  });

  it('reorder_slots reverses the slots, and a partial list changes nothing', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const created = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Reorder',
        fields: [{ ref: 'what', label: 'What', fieldType: 'text' }],
        slots: [{ values: { what: 'a' } }, { values: { what: 'b' } }, { values: { what: 'c' } }],
      },
    });
    expect(created.isError, JSON.stringify(created.structuredContent)).toBeFalsy();
    type Shown = { id: string; values: { what: string }; sortOrder: number };
    const c = created.structuredContent as { signup: { id: string }; slots: Shown[] };
    const reversed = c.slots.map((s) => s.id).reverse();
    const moved = await client.callTool({
      name: 'reorder_slots',
      arguments: { signupId: c.signup.id, slotIds: reversed },
    });
    expect(moved.isError, JSON.stringify(moved.structuredContent)).toBeFalsy();
    const m = moved.structuredContent as { slots: Shown[] };
    expect(m.slots.map((s) => s.id)).toEqual(reversed);

    const partial = await client.callTool({
      name: 'reorder_slots',
      arguments: { signupId: c.signup.id, slotIds: reversed.slice(1) },
    });
    expect(partial.isError).toBe(true);
    expect(partial.structuredContent).toMatchObject({
      error: { code: 'invalid_input', field: 'slotIds', details: { missing: [reversed[0]] } },
    });

    const detail = await client.callTool({
      name: 'get_signup',
      arguments: { signupId: c.signup.id },
    });
    const d = detail.structuredContent as { slots: Shown[] };
    expect(d.slots.map((s) => s.values.what)).toEqual(['c', 'b', 'a']);
    expect(d.slots.map((s) => s.sortOrder)).toEqual([0, 1, 2]);
  });

  it('update_slot refuses a sortOrder, names reorder_slots, and the order stays put', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const created = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'No single numbers',
        fields: [{ ref: 'what', label: 'What', fieldType: 'text' }],
        slots: [{ values: { what: 'a' } }, { values: { what: 'b' } }],
      },
    });
    expect(created.isError, JSON.stringify(created.structuredContent)).toBeFalsy();
    type Shown = { id: string; values: { what: string }; sortOrder: number };
    const c = created.structuredContent as { signup: { id: string }; slots: Shown[] };

    const r = await client.callTool({
      name: 'update_slot',
      arguments: { slotId: c.slots[1]!.id, sortOrder: 0 },
    });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ error: { code: 'invalid_input' } });
    expect(JSON.stringify(r.structuredContent)).toContain('reorder_slots');

    const detail = await client.callTool({
      name: 'get_signup',
      arguments: { signupId: c.signup.id },
    });
    const d = detail.structuredContent as { slots: Shown[] };
    expect(d.slots.map((s) => [s.values.what, s.sortOrder])).toEqual([
      ['a', 0],
      ['b', 1],
    ]);
  });

  // Postgres can't store a NUL in jsonb: without the check the tool failed
  // with an unstructured internal error.
  it('update_slot refuses a NUL character in a text value as a structured invalid_input', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const created = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'No NUL in values',
        fields: [{ ref: 'what', label: 'What', fieldType: 'text' }],
        slots: [{ values: { what: 'a' } }],
      },
    });
    expect(created.isError, JSON.stringify(created.structuredContent)).toBeFalsy();
    const c = created.structuredContent as { slots: { id: string }[] };

    const r = await client.callTool({
      name: 'update_slot',
      arguments: { slotId: c.slots[0]!.id, values: { what: 'a\u0000' } },
    });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({
      error: { code: 'invalid_input', field: 'what' },
    });
  });

  type ShownSlot = { id: string; values: Record<string, unknown>; capacity: number | null };

  async function createRota(
    client: Awaited<ReturnType<typeof connectTestClient>>,
    title: string,
    slotCount: number,
  ) {
    const created = await client.callTool({
      name: 'create_signup',
      arguments: {
        title,
        fields: [
          { ref: 'what', label: 'What', fieldType: 'text' },
          { ref: 'date', label: 'Date', fieldType: 'date' },
        ],
        slots: Array.from({ length: slotCount }, (_, i) => ({
          values: { what: `Shift ${i + 1}`, date: '2030-05-01' },
        })),
      },
    });
    expect(created.isError, JSON.stringify(created.structuredContent)).toBeFalsy();
    return created.structuredContent as { signup: { id: string }; slots: ShownSlot[] };
  }

  it('update_slots fills in a new field on 30 slots in one call, and get_signup shows it', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const c = await createRota(client, 'Fill in a field', 30);
    const field = await client.callTool({
      name: 'add_field',
      arguments: { signupId: c.signup.id, ref: 'where', label: 'Where', fieldType: 'text' },
    });
    expect(field.isError, JSON.stringify(field.structuredContent)).toBeFalsy();

    const r = await client.callTool({
      name: 'update_slots',
      arguments: {
        signupId: c.signup.id,
        slots: c.slots.map((s, i) => ({
          slotId: s.id,
          values: { ...s.values, where: `Room ${i + 1}` },
        })),
      },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    const updated = (r.structuredContent as { slots: ShownSlot[] }).slots;
    expect(updated.map((s) => s.id)).toEqual(c.slots.map((s) => s.id));

    const detail = await client.callTool({
      name: 'get_signup',
      arguments: { signupId: c.signup.id },
    });
    const d = detail.structuredContent as { slots: ShownSlot[] };
    expect(d.slots).toHaveLength(30);
    for (const [i, s] of c.slots.entries()) {
      expect(d.slots.find((x) => x.id === s.id)?.values).toEqual({
        what: `Shift ${i + 1}`,
        date: '2030-05-01',
        where: `Room ${i + 1}`,
      });
    }

    const logged = await db
      .select({ payload: activity.payload })
      .from(activity)
      .where(and(eq(activity.signupId, c.signup.id), eq(activity.eventType, 'slot.updated')));
    expect(logged).toHaveLength(1);
    expect(logged[0]!.payload).toMatchObject({
      slotIds: c.slots.map((s) => s.id),
      changed: ['values'],
      bulk: true,
    });
  });

  it('update_slots changes nothing when one row is refused, and names that row', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const c = await createRota(client, 'All or nothing', 3);
    const other = await createRota(client, 'Another signup', 1);
    const read = async () =>
      (
        (await client.callTool({ name: 'get_signup', arguments: { signupId: c.signup.id } }))
          .structuredContent as { slots: ShownSlot[] }
      ).slots;
    const before = await read();

    const badValue = await client.callTool({
      name: 'update_slots',
      arguments: {
        signupId: c.signup.id,
        slots: [
          { slotId: c.slots[0]!.id, capacity: 4 },
          { slotId: c.slots[1]!.id, values: { what: 'Late', date: 'next Tuesday' } },
        ],
      },
    });
    expect(badValue.isError).toBe(true);
    expect(badValue.structuredContent).toMatchObject({
      error: { code: 'invalid_input', field: 'slots.1.values.date' },
    });

    const foreign = await client.callTool({
      name: 'update_slots',
      arguments: {
        signupId: c.signup.id,
        slots: [
          { slotId: c.slots[0]!.id, capacity: 4 },
          { slotId: other.slots[0]!.id, capacity: 4 },
        ],
      },
    });
    expect(foreign.isError).toBe(true);
    expect(foreign.structuredContent).toMatchObject({
      error: { code: 'invalid_input', field: 'slots.1.slotId' },
    });

    expect(await read()).toEqual(before);
    const otherAfter = await client.callTool({
      name: 'get_signup',
      arguments: { signupId: other.signup.id },
    });
    expect((otherAfter.structuredContent as { slots: ShownSlot[] }).slots[0]!.capacity).toBe(1);
  });

  it('update_slots refuses a row that changes nothing, and a call over 200 rows', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const c = await createRota(client, 'Nothing to change', 2);

    const empty = await client.callTool({
      name: 'update_slots',
      arguments: {
        signupId: c.signup.id,
        slots: [{ slotId: c.slots[0]!.id, capacity: 4 }, { slotId: c.slots[1]!.id }],
      },
    });
    expect(empty.isError).toBe(true);
    expect(empty.structuredContent).toStrictEqual({
      error: {
        code: 'invalid_input',
        message: 'nothing to update',
        field: 'slots.1',
        suggestion: 'pass values, capacity or status',
      },
    });

    const tooMany = await client.callTool({
      name: 'update_slots',
      arguments: {
        signupId: c.signup.id,
        slots: Array.from({ length: 201 }, () => ({ slotId: c.slots[0]!.id, capacity: 4 })),
      },
    });
    expect(tooMany.isError).toBe(true);
    expect(tooMany.structuredContent).toMatchObject({
      error: { code: 'invalid_input', field: 'slots' },
    });

    const shown = await client.callTool({
      name: 'get_signup',
      arguments: { signupId: c.signup.id },
    });
    expect((shown.structuredContent as { slots: ShownSlot[] }).slots[0]!.capacity).not.toBe(4);
  });

  it('update_slots refuses a capacity below the places taken', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const c = await createRota(client, 'Capacity floor', 2);
    await client.callTool({
      name: 'update_slot',
      arguments: { slotId: c.slots[1]!.id, capacity: 3 },
    });
    await publishSignup(db, ctx.actor, c.signup.id);
    const commit = await commitToSlot(db, c.slots[1]!.id, {
      name: 'Pat',
      email: 'pat@example.com',
      quantity: 2,
    });
    expect(commit.ok, JSON.stringify(commit)).toBe(true);

    const r = await client.callTool({
      name: 'update_slots',
      arguments: {
        signupId: c.signup.id,
        slots: [
          { slotId: c.slots[0]!.id, status: 'closed' },
          { slotId: c.slots[1]!.id, capacity: 1 },
        ],
      },
    });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toStrictEqual({
      error: {
        code: 'conflict',
        message: 'capacity (1) is less than active quantity (2)',
        field: 'slots.1.capacity',
        received: 1,
        suggestion: 'cancel some commitments before lowering capacity',
        details: { reason: 'capacity_below_taken', taken: 2, slotId: c.slots[1]!.id },
      },
    });
    const detail = await client.callTool({
      name: 'get_signup',
      arguments: { signupId: c.signup.id },
    });
    const d = detail.structuredContent as { slots: (ShownSlot & { status: string })[] };
    expect(d.slots.map((s) => s.status)).toEqual(['open', 'open']);
  });

  it('update_slots writes one slot.rescheduled for each slot it moves to a new date', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const c = await createRota(client, 'Move two', 3);
    const r = await client.callTool({
      name: 'update_slots',
      arguments: {
        signupId: c.signup.id,
        slots: [
          { slotId: c.slots[0]!.id, values: { what: 'Shift 1', date: '2030-05-08' } },
          { slotId: c.slots[1]!.id, values: { what: 'Shift 2', date: '2030-05-09' } },
          // Same date: values change, the slot doesn't move.
          { slotId: c.slots[2]!.id, values: { what: 'Shift three', date: '2030-05-01' } },
        ],
      },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();

    const moves = await db
      .select({ payload: activity.payload })
      .from(activity)
      .where(and(eq(activity.signupId, c.signup.id), eq(activity.eventType, 'slot.rescheduled')));
    const bySlot = new Map(
      moves.map((m) => {
        const p = m.payload as { slotId: string; from: string | null; to: string | null };
        return [p.slotId, p];
      }),
    );
    expect(moves).toHaveLength(2);
    expect(bySlot.get(c.slots[0]!.id)).toMatchObject({
      from: '2030-05-01T12:00:00.000Z',
      to: '2030-05-08T12:00:00.000Z',
    });
    expect(bySlot.get(c.slots[1]!.id)).toMatchObject({
      from: '2030-05-01T12:00:00.000Z',
      to: '2030-05-09T12:00:00.000Z',
    });
  });

  async function createWithFields(
    client: Awaited<ReturnType<typeof connectTestClient>>,
    title: string,
  ) {
    const created = await client.callTool({
      name: 'create_signup',
      arguments: {
        title,
        fields: [
          { ref: 'what', label: 'What', fieldType: 'text' },
          { ref: 'who', label: 'Who', fieldType: 'text' },
        ],
        slots: [{ values: { what: 'Fruit', who: 'Class 3' } }],
      },
    });
    expect(created.isError, JSON.stringify(created.structuredContent)).toBeFalsy();
    return created.structuredContent as {
      signup: { id: string };
      fields: { id: string; ref: string }[];
    };
  }

  type ShownField = { id: string; ref: string; sortOrder: number };
  async function fieldsOf(client: Awaited<ReturnType<typeof connectTestClient>>, signupId: string) {
    const detail = await client.callTool({ name: 'get_signup', arguments: { signupId } });
    return (detail.structuredContent as { fields: ShownField[] }).fields.map((f) => [
      f.ref,
      f.sortOrder,
    ]);
  }

  it('update_field stores List choices trimmed, and refuses blank or repeated ones', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const c = await createWithFields(client, 'List choices');
    const added = await client.callTool({
      name: 'add_field',
      arguments: {
        signupId: c.signup.id,
        ref: 'shift',
        label: 'Shift',
        fieldType: 'enum',
        choices: ['AM'],
      },
    });
    expect(added.isError, JSON.stringify(added.structuredContent)).toBeFalsy();
    const fieldId = (added.structuredContent as { field: { id: string } }).field.id;

    const padded = await client.callTool({
      name: 'update_field',
      arguments: { fieldId, config: { fieldType: 'enum', choices: [' PM ', 'AM'] } },
    });
    expect(padded.isError, JSON.stringify(padded.structuredContent)).toBeFalsy();
    expect((padded.structuredContent as { field: { config: unknown } }).field.config).toEqual({
      fieldType: 'enum',
      choices: ['PM', 'AM'],
    });
    const slot = await client.callTool({
      name: 'add_slots',
      arguments: { signupId: c.signup.id, rows: [{ values: { what: 'Desk', shift: 'PM' } }] },
    });
    expect(slot.isError, JSON.stringify(slot.structuredContent)).toBeFalsy();

    for (const choices of [
      [' ', 'AM'],
      ['AM', 'AM'],
    ]) {
      const refused = await client.callTool({
        name: 'update_field',
        arguments: { fieldId, config: { fieldType: 'enum', choices } },
      });
      expect((refused.structuredContent as { error: { code: string } }).error.code).toBe(
        'invalid_input',
      );
    }
  });

  it('add_field adds a money field in the currency sent, and its slots take amounts', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const id = await createVia(client, 'Priced slots');
    const added = await client.callTool({
      name: 'add_field',
      arguments: {
        signupId: id,
        ref: 'price',
        label: 'Price',
        fieldType: 'money',
        currency: 'EUR',
      },
    });
    expect(added.structuredContent).toMatchObject({
      field: { fieldType: 'money', config: { fieldType: 'money', currency: 'EUR' } },
    });
    const addPriced = (price: unknown) =>
      client.callTool({
        name: 'add_slots',
        arguments: { signupId: id, rows: [{ values: { what: 'Stall', price } }] },
      });
    expect((await addPriced(12.5)).structuredContent).toMatchObject({
      slots: [{ values: { price: 12.5 } }],
    });
    expect((await addPriced('€12.50')).structuredContent).toMatchObject({
      error: { code: 'invalid_input' },
    });
  });

  it('add_field with beforeFieldId puts the new field first, and get_signup agrees', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const c = await createWithFields(client, 'Field first');
    const added = await client.callTool({
      name: 'add_field',
      arguments: {
        signupId: c.signup.id,
        ref: 'date',
        label: 'Date',
        fieldType: 'date',
        beforeFieldId: c.fields[0]!.id,
      },
    });
    expect(added.isError, JSON.stringify(added.structuredContent)).toBeFalsy();
    expect((added.structuredContent as { field: ShownField }).field.sortOrder).toBe(0);
    expect(await fieldsOf(client, c.signup.id)).toEqual([
      ['date', 0],
      ['what', 1],
      ['who', 2],
    ]);
  });

  it('add_field refuses a sortOrder and names beforeFieldId', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const c = await createWithFields(client, 'Field sortOrder refused');
    const r = await client.callTool({
      name: 'add_field',
      arguments: {
        signupId: c.signup.id,
        ref: 'date',
        label: 'Date',
        fieldType: 'date',
        sortOrder: 0,
      },
    });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ error: { code: 'invalid_input' } });
    expect(JSON.stringify(r.structuredContent)).toContain('beforeFieldId');
    expect(await fieldsOf(client, c.signup.id)).toEqual([
      ['what', 0],
      ['who', 1],
    ]);
  });

  it('reorder_fields gives the order asked for, 0..n-1, the same on every read', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const c = await createWithFields(client, 'Reorder fields');
    const reversed = c.fields.map((f) => f.id).reverse();
    const moved = await client.callTool({
      name: 'reorder_fields',
      arguments: { signupId: c.signup.id, fieldIds: reversed },
    });
    expect(moved.isError, JSON.stringify(moved.structuredContent)).toBeFalsy();
    expect((moved.structuredContent as { fields: ShownField[] }).fields.map((f) => f.id)).toEqual(
      reversed,
    );
    for (let i = 0; i < 3; i++) {
      expect(await fieldsOf(client, c.signup.id)).toEqual([
        ['who', 0],
        ['what', 1],
      ]);
    }

    const partial = await client.callTool({
      name: 'reorder_fields',
      arguments: { signupId: c.signup.id, fieldIds: reversed.slice(1) },
    });
    expect(partial.isError).toBe(true);
    expect(partial.structuredContent).toMatchObject({
      error: { code: 'invalid_input', field: 'fieldIds', details: { missing: [reversed[0]] } },
    });
  });

  it('update_field refuses a sortOrder, names reorder_fields, and the order stays put', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const c = await createWithFields(client, 'No single field numbers');
    const r = await client.callTool({
      name: 'update_field',
      arguments: { fieldId: c.fields[1]!.id, sortOrder: 0 },
    });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ error: { code: 'invalid_input' } });
    expect(JSON.stringify(r.structuredContent)).toContain('reorder_fields');
    expect(await fieldsOf(client, c.signup.id)).toEqual([
      ['what', 0],
      ['who', 1],
    ]);
  });

  it('a viewer cannot reorder fields', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const c = await createWithFields(client, 'Viewer reorder');
    const viewer = await connectTestClient(viewerCtx, TOOLS);
    const r = await viewer.callTool({
      name: 'reorder_fields',
      arguments: { signupId: c.signup.id, fieldIds: c.fields.map((f) => f.id).reverse() },
    });
    expect(r.isError).toBe(true);
    expect((r.structuredContent as { error: { code: string } }).error.code).toBe('forbidden');
  });

  it('a viewer cannot add slots', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const id = await createVia(client, 'Viewer check');
    const viewer = await connectTestClient(viewerCtx, TOOLS);
    const r = await viewer.callTool({
      name: 'add_slots',
      arguments: { signupId: id, rows: [{ values: { what: 'y' } }] },
    });
    expect(r.isError).toBe(true);
    expect((r.structuredContent as { error: { code: string } }).error.code).toBe('forbidden');
  });

  it('delete_slot refuses a slot someone committed to until forced, then reports the loss', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const id = await createVia(client, 'Orphan check');
    await client.callTool({ name: 'publish_signup', arguments: { signupId: id } });
    const detail = await client.callTool({ name: 'get_signup', arguments: { signupId: id } });
    const slotId = (detail.structuredContent as { slots: { id: string }[] }).slots[0]!.id;
    const commit = await commitToSlot(db, slotId, { name: 'Sam', email: 'sam@example.com' });
    expect(commit.ok).toBe(true);
    const refused = await client.callTool({ name: 'delete_slot', arguments: { slotId } });
    expect(
      (refused.structuredContent as { error: { code: string; details: { filled: number } } }).error,
    ).toMatchObject({ code: 'conflict', details: { filled: 1 } });
    expect(
      await db
        .select({ id: commitments.id })
        .from(commitments)
        .where(eq(commitments.slotId, slotId)),
    ).toHaveLength(1);
    const forced = await client.callTool({
      name: 'delete_slot',
      arguments: { slotId, force: true },
    });
    expect(forced.structuredContent).toEqual({ deleted: true, commitmentsRemoved: 1 });
    // The slot foreign key cascades, so the commitment goes with the slot. Pre-existing; asserted here.
    expect(
      await db
        .select({ id: commitments.id })
        .from(commitments)
        .where(eq(commitments.slotId, slotId)),
    ).toHaveLength(0);
  });

  it('delete_slot counts the places taken, not the number of commitments', async () => {
    // One commitment can reserve several places. Counting rows understated
    // what the organizer is about to take away.
    const client = await connectTestClient(ctx, TOOLS);
    const id = await createVia(client, 'Quantity check');
    await client.callTool({ name: 'publish_signup', arguments: { signupId: id } });
    const added = await client.callTool({
      name: 'add_slots',
      arguments: { signupId: id, rows: [{ values: { what: 'Bulk buy' }, capacity: 5 }] },
    });
    const slotId = (added.structuredContent as { slots: { id: string }[] }).slots[0]!.id;
    const commit = await commitToSlot(db, slotId, {
      name: 'Sam',
      email: 'sam@example.com',
      quantity: 3,
    });
    expect(commit.ok, JSON.stringify(commit)).toBe(true);

    const refused = await client.callTool({ name: 'delete_slot', arguments: { slotId } });
    const error = (
      refused.structuredContent as {
        error: { code: string; message: string; details: { filled: number; commitments: number } };
      }
    ).error;
    expect(error).toMatchObject({ code: 'conflict', details: { filled: 3, commitments: 1 } });
    expect(error.message).toContain('3 people have');

    const forced = await client.callTool({
      name: 'delete_slot',
      arguments: { slotId, force: true },
    });
    expect(forced.structuredContent).toEqual({ deleted: true, commitmentsRemoved: 1 });
  });

  it('every row the client wrote for a signup is attributed to the connected app', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const id = await createVia(client, 'Attribution');
    const f = await client.callTool({
      name: 'add_field',
      arguments: { signupId: id, ref: 'n', label: 'N', fieldType: 'number' },
    });
    const fieldId = (f.structuredContent as { field: { id: string } }).field.id;
    await client.callTool({ name: 'update_field', arguments: { fieldId, label: 'Number' } });
    const added = await client.callTool({
      name: 'add_slots',
      arguments: { signupId: id, rows: [{ values: { what: 'x', n: 2 } }] },
    });
    const slotId = (added.structuredContent as { slots: { id: string }[] }).slots[0]!.id;
    await client.callTool({ name: 'update_slot', arguments: { slotId, capacity: 2 } });
    await client.callTool({ name: 'delete_slot', arguments: { slotId } });
    await client.callTool({ name: 'delete_field', arguments: { fieldId } });
    await client.callTool({ name: 'publish_signup', arguments: { signupId: id } });
    const rows = await db
      .select({
        eventType: activity.eventType,
        actorType: activity.actorType,
        payload: activity.payload,
      })
      .from(activity)
      .where(eq(activity.signupId, id));
    const organizerRows = rows.filter((r) => r.actorType === 'organizer');
    expect(organizerRows.map((r) => r.eventType).sort()).toEqual(
      [
        'field.created',
        'field.deleted',
        'field.updated',
        'signup.created',
        'signup.published',
        'slot.created',
        'slot.deleted',
        'slot.updated',
      ].sort(),
    );
    for (const r of organizerRows)
      expect(r.payload, r.eventType).toMatchObject({ viaClientId: CLIENT });
    expect(rows.find((r) => r.eventType === 'slot.created')?.payload).toMatchObject({
      slotIds: [slotId],
    });
  });
});

describe('failed tool calls on Postgres', () => {
  beforeEach(clearFailedCalls);
  afterEach(() => {
    failedCallInsert.fails = false;
  });

  async function failedCalls(actorId: string) {
    return db
      .select({
        payload: activity.payload,
        signupId: activity.signupId,
        workspaceId: activity.workspaceId,
        actorType: activity.actorType,
      })
      .from(activity)
      .where(and(eq(activity.eventType, 'mcp.call_failed'), eq(activity.actorId, actorId)))
      .orderBy(asc(activity.occurredAt));
  }

  /** update_signup refused for its one-letter title. */
  async function refusedUpdate(client: Awaited<ReturnType<typeof connectTestClient>>) {
    const draft = await createSignup(db, ctx.actor, workspaceId, { title: 'Refused update' });
    if (!draft.ok) throw new Error(JSON.stringify(draft.error));
    return () =>
      client.callTool({
        name: 'update_signup',
        arguments: { signupId: draft.value.id, title: 'a' },
      });
  }

  it('a successful create_signup and get_signup write no mcp.call_failed row', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const created = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Works fine',
        fields: [{ ref: 'a', label: 'A', fieldType: 'text' }],
        slots: [{ values: { a: 'x' } }],
      },
    });
    expect(created.isError, JSON.stringify(created.structuredContent)).toBeFalsy();
    const signupId = (created.structuredContent as { signup: { id: string } }).signup.id;
    const read = await client.callTool({ name: 'get_signup', arguments: { signupId } });
    expect(read.isError, JSON.stringify(read.structuredContent)).toBeFalsy();
    expect(await failedCalls(organizerId)).toEqual([]);
  });

  it('a viewer’s write writes one row, forbidden, as the viewer through the app', async () => {
    const client = await connectTestClient(viewerCtx, TOOLS);
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Nope nope',
        fields: [{ ref: 'a', label: 'A', fieldType: 'text' }],
        slots: [{ values: { a: 'x' } }],
      },
    });
    expect((r.structuredContent as { error: { code: string } }).error.code).toBe('forbidden');
    expect(await failedCalls(viewerId)).toEqual([
      {
        payload: { tool: 'create_signup', code: 'forbidden', viaClientId: CLIENT },
        signupId: null,
        workspaceId: null,
        actorType: 'organizer',
      },
    ]);
  });

  it('returns the same result when the row’s insert fails', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const call = await refusedUpdate(client);
    const recorded = await call();
    expect(recorded.isError).toBe(true);
    expect(await failedCalls(organizerId)).toHaveLength(1);

    failedCallInsert.fails = true;
    const unrecorded = await call();
    expect(unrecorded).toEqual(recorded);
    expect(await failedCalls(organizerId)).toHaveLength(1);
  });

  it('past the cap, a failed call returns the same error and writes no row', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const call = await refusedUpdate(client);
    const underCap = await call();
    expect(await failedCalls(organizerId)).toHaveLength(1);

    // Spend the rest of this hour's cap.
    const cap = RateLimits.mcpFailedCallsPerOrganizer;
    await chargeRateLimit(db, cap, organizerId, cap.max - 1);
    const overCap = await call();
    expect(overCap).toEqual(underCap);
    expect((overCap.structuredContent as { error: { code: string } }).error.code).toBe(
      'invalid_input',
    );
    expect(await failedCalls(organizerId)).toHaveLength(1);
  });

  it('a publish refused for no slots keeps its signup.publish_refused row and adds mcp.call_failed', async () => {
    const client = await connectTestClient(ctx, TOOLS);
    const draft = await createSignup(
      db,
      ctx.actor,
      workspaceId,
      { title: 'No slots yet' },
      { template: { id: 'empty', fields: [], slots: [] } },
    );
    if (!draft.ok) throw new Error(JSON.stringify(draft.error));
    const r = await client.callTool({
      name: 'publish_signup',
      arguments: { signupId: draft.value.id },
    });
    expect((r.structuredContent as { error: { code: string } }).error.code).toBe('conflict');

    const refused = await db
      .select({ payload: activity.payload })
      .from(activity)
      .where(
        and(
          eq(activity.signupId, draft.value.id),
          eq(activity.eventType, 'signup.publish_refused'),
        ),
      );
    expect(refused.map((row) => row.payload)).toEqual([
      { code: 'conflict', reason: 'no_slots', viaClientId: CLIENT },
    ]);
    expect((await failedCalls(organizerId)).map((row) => row.payload)).toEqual([
      { tool: 'publish_signup', code: 'conflict', reason: 'no_slots', viaClientId: CLIENT },
    ]);
  });
});
