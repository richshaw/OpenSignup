import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { publishAction, reopenAction } from '@/app/(organizer)/app/(chrome)/signups/[id]/actions';
import { POST as postPublish } from '@/app/api/signups/[id]/publish/route';
import { POST as postReopen } from '@/app/api/signups/[id]/reopen/route';
import { PATCH as patchSignup } from '@/app/api/signups/[id]/route';
import { getDb, type Db } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { signups } from '@/db/schema/signups';
import { workspaces } from '@/db/schema/workspaces';
import { serviceError } from '@/lib/errors';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import { err, ok } from '@/lib/result';
import { connectTestClient } from '@/mcp/testing/client';
import { contextForOrganizer } from '@/mcp/testing/context';
import { TOOLS } from '@/mcp/tools';
import type {
  OpeningSignup,
  PublishAnswers,
  PublishRefusal,
  PublishRule,
} from '@/services/site-rules';
import {
  archiveSignup,
  closeSignup,
  createSignup,
  publishSignup,
  reopenSignup,
  updateSignup,
} from '@/services/signups';
import { addSlot } from '@/services/slots';

// The site's rule, which each test sets, in place of vitest.db.setup.ts's null.
const site = vi.hoisted(() => ({
  rule: null as PublishRule | null,
  answers: null as PublishAnswers | null,
}));
vi.mock('@/site/publish-rule', () => ({
  get publishRule() {
    return site.rule;
  },
}));
vi.mock('@/site/publish-answers', () => ({
  get publishAnswers() {
    return site.answers;
  },
}));
// As Next.js does it, by throwing. Any other use of it would fail a test.
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`redirected to ${path}`);
  },
}));

// The site's words for `site.no_venue`. It has none for any other reason.
vi.mock('@/messages/extensions/en.json', () => ({
  default: {
    organizer: {
      extensions: {
        publish: {
          no_venue: {
            title: 'Add a venue first',
            body: '{count, plural, one {# slot has} other {# slots have}} no venue.',
            action: 'Add a venue',
            dismiss: 'Later',
          },
        },
      },
    },
  },
}));

// The web app and the REST API read the organizer from the session cookie.
const session = vi.hoisted(() => ({ actor: { kind: 'anonymous' } as Actor }));
vi.mock('@/auth/session', async () => {
  const { sessionOf } = await import('@/auth/testing/session');
  return {
    getOrganizerSession: async () => sessionOf(session.actor),
    requireOrganizerSession: async () => sessionOf(session.actor),
    toActor: () => session.actor,
  };
});
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath }));

// Counts the fields a publish reads for the rule, which it must not without one.
const fieldReads = vi.hoisted(() => ({ count: 0 }));
vi.mock('./slot-fields', async (importOriginal) => {
  const real = await importOriginal<typeof import('./slot-fields')>();
  return {
    ...real,
    listFieldsForSignup: (...args: Parameters<typeof real.listFieldsForSignup>) => {
      fieldReads.count += 1;
      return real.listFieldsForSignup(...args);
    },
  };
});

const db: Db = getDb();
const organizerId = makeId('org');
const workspaceId = makeId('ws');
const actor: Actor = {
  kind: 'organizer',
  id: organizerId,
  email: `${organizerId.toLowerCase()}@example.test`,
  workspaceIds: [workspaceId],
  workspaceRoles: { [workspaceId]: 'owner' },
};

beforeAll(async () => {
  await db.insert(organizers).values({
    id: organizerId,
    email: actor.email,
    defaultWorkspaceId: workspaceId,
  });
  await db.insert(workspaces).values({
    id: workspaceId,
    slug: `site-publish-${workspaceId.slice(-8).toLowerCase()}`,
    name: 'Site publish rule test',
    type: 'personal',
    plan: 'free',
  });
  await db
    .insert(workspaceMembers)
    .values({ id: makeId('mem'), workspaceId, organizerId, role: 'owner', status: 'active' });
});

afterAll(async () => {
  await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
  await db.delete(organizers).where(eq(organizers.id, organizerId));
});

beforeEach(() => {
  site.rule = null;
  site.answers = null;
  session.actor = actor;
  revalidatePath.mockClear();
});

/** A draft with the starting fields, What and Date, and one slot more than the empty one it starts with. */
async function draft(): Promise<string> {
  const created = await createSignup(db, actor, workspaceId, {
    title: 'Snack duty',
    description: '',
    tags: [],
    visibility: 'unlisted',
    settings: {},
  });
  if (!created.ok) throw new Error(created.error.message);
  const slot = await addSlot(db, actor, created.value.id, {
    values: { what: 'Fruit' },
    capacity: 5,
  });
  if (!slot.ok) throw new Error(slot.error.message);
  return created.value.id;
}

/** A signup published and closed again, while the site has no rule. */
async function closed(): Promise<string> {
  const id = await draft();
  for (const change of [publishSignup, closeSignup]) {
    const done = await change(db, actor, id);
    if (!done.ok) throw new Error(done.error.message);
  }
  return id;
}

const HOUR_MS = 3_600_000;
const hoursFromNow = (hours: number) => new Date(Date.now() + hours * HOUR_MS);

/** A signup published while the site has no rule, whose closing time is `closesAt`: an hour ago, unless given. */
async function published(closesAt: Date | null = hoursFromNow(-1)): Promise<string> {
  const id = await draft();
  const done = await publishSignup(db, actor, id);
  if (!done.ok) throw new Error(done.error.message);
  await db.update(signups).set({ closesAt }).where(eq(signups.id, id));
  return id;
}

const REFUSAL: PublishRefusal = {
  kind: 'refuse',
  reason: 'site.no_venue',
  message: 'Add a venue at /app/venues, then publish again.',
  values: { count: 2 },
  href: '/app/venues',
};
/** `REFUSAL`, as every caller of the API gets it. */
const CONFLICT = {
  code: 'conflict',
  message: 'Add a venue at /app/venues, then publish again.',
  details: { reason: 'site.no_venue', values: { count: 2 }, href: '/app/venues' },
};

/** A rule that answers `refusal` every time, and keeps what it was told. */
function refusing(refusal: PublishRefusal = REFUSAL) {
  const seen: OpeningSignup[] = [];
  site.rule = async (_tx, opening) => {
    seen.push(opening);
    return refusal;
  };
  return seen;
}

const statusOf = async (id: string) =>
  (await db.select({ status: signups.status }).from(signups).where(eq(signups.id, id)))[0]?.status;

const rowOf = async (id: string) => (await db.select().from(signups).where(eq(signups.id, id)))[0];

/** What was recorded about opening the signup, or being refused. */
const recorded = (id: string) =>
  db
    .select({ eventType: activity.eventType, payload: activity.payload })
    .from(activity)
    .where(
      and(
        eq(activity.signupId, id),
        inArray(activity.eventType, [
          'signup.published',
          'signup.reopened',
          'signup.publish_refused',
        ]),
      ),
    );

function post(route: typeof postPublish, id: string, path: string) {
  const req = new NextRequest(`http://localhost/api/signups/${id}/${path}`, { method: 'POST' });
  return route(req, { params: Promise.resolve({ id }) });
}

describe("a site's rule for publishing (db)", () => {
  it('refuses a publish with its reason, values and link, and records it as our own are', async () => {
    const id = await draft();
    const seen = refusing();

    expect(await publishSignup(db, actor, id)).toEqual({ ok: false, error: CONFLICT });

    expect(seen).toHaveLength(1);
    expect(seen[0]!.signup).toMatchObject({ id, status: 'draft' });
    expect(seen[0]!.fields.map((f) => f.ref)).toEqual(['what', 'date']);
    expect(seen[0]!.slots.map((s) => s.values)).toEqual([{}, { what: 'Fruit' }]);
    expect(await statusOf(id)).toBe('draft');
    expect(await recorded(id)).toEqual([
      {
        eventType: 'signup.publish_refused',
        payload: { code: 'conflict', reason: 'site.no_venue' },
      },
    ]);
  });

  it('refuses a reopen, and leaves the signup closed', async () => {
    const id = await closed();
    const seen = refusing();

    expect(await reopenSignup(db, actor, id)).toEqual({ ok: false, error: CONFLICT });

    expect(seen[0]!.signup.status).toBe('closed');
    expect(await statusOf(id)).toBe('closed');
    // Only the publish from before: a refused reopen isn't recorded, whoever refuses it.
    expect((await recorded(id)).map((row) => row.eventType)).toEqual(['signup.published']);
  });

  it('lets through what it has nothing against', async () => {
    const id = await draft();
    const rule = vi.fn<PublishRule>(async () => null);
    site.rule = rule;

    expect((await publishSignup(db, actor, id)).ok).toBe(true);
    expect((await closeSignup(db, actor, id)).ok).toBe(true);
    // Not asked about a close.
    expect(rule).toHaveBeenCalledTimes(1);
    expect((await reopenSignup(db, actor, id)).ok).toBe(true);
    expect(rule).toHaveBeenCalledTimes(2);
    expect((await archiveSignup(db, actor, id)).ok).toBe(true);
    expect(rule).toHaveBeenCalledTimes(2);
  });

  it('is asked last, only once our own checks have passed', async () => {
    const seen = refusing();
    const empty = await createSignup(
      db,
      actor,
      workspaceId,
      { title: 'No slots yet' },
      { template: { id: 'empty', fields: [], slots: [] } },
    );
    if (!empty.ok) throw new Error(empty.error.message);
    const noSlots = await publishSignup(db, actor, empty.value.id);
    expect(!noSlots.ok && noSlots.error.details?.reason).toBe('no_slots');

    const notClosed = await reopenSignup(db, actor, await draft());
    expect(!notClosed.ok && notClosed.error.details?.reason).toBe('status_changed');

    const viewer: Actor = { ...actor, workspaceRoles: { [workspaceId]: 'viewer' } };
    await expect(publishSignup(db, viewer, await draft())).rejects.toThrow();
    expect(seen).toEqual([]);
  });

  it('reads nothing more for a site with no rule', async () => {
    const id = await draft();
    fieldReads.count = 0;
    expect((await publishSignup(db, actor, id)).ok).toBe(true);
    expect(fieldReads.count).toBe(0);
  });

  it('undoes the publish when the rule throws, or answers with a mistake', async () => {
    const id = await draft();
    site.rule = async () => {
      throw new Error('the site broke');
    };
    await expect(publishSignup(db, actor, id)).rejects.toThrow('the site broke');

    refusing({ ...REFUSAL, reason: 'site.no venue' });
    await expect(publishSignup(db, actor, id)).rejects.toThrow('site.no venue');
    for (const href of [
      'https://elsewhere.example/venues',
      '//elsewhere.example',
      '/\\elsewhere.example',
      'app',
      '',
    ]) {
      refusing({ ...REFUSAL, href });
      await expect(publishSignup(db, actor, id)).rejects.toThrow('href');
    }
    expect(await statusOf(id)).toBe('draft');
  });
});

// A signup past its closing time shows as closed while its status stays open,
// so a change to that time can open it again without a reopen.
describe("a site's rule for publishing, when a closing time changes (db)", () => {
  it.each([
    ['cleared', () => null],
    ['moved later', () => hoursFromNow(24).toISOString()],
  ])('refuses one that has passed being %s, and changes nothing', async (_how, closesAt) => {
    const id = await published();
    const before = await rowOf(id);
    const seen = refusing();

    expect(
      await updateSignup(db, actor, id, { title: 'Fruit duty', closesAt: closesAt() }),
    ).toEqual({ ok: false, error: CONFLICT });

    expect(seen).toHaveLength(1);
    expect(seen[0]!.signup).toEqual(before);
    expect(seen[0]!.fields.map((f) => f.ref)).toEqual(['what', 'date']);
    expect(seen[0]!.slots.map((s) => s.values)).toEqual([{}, { what: 'Fruit' }]);
    expect(await rowOf(id)).toEqual(before);
  });

  it('opens the signup again when the rule has nothing against it', async () => {
    const id = await published();
    const rule = vi.fn<PublishRule>(async () => null);
    site.rule = rule;
    const updated = await updateSignup(db, actor, id, { closesAt: null });
    expect(updated.ok && updated.value.closesAt).toBeNull();
    expect(rule).toHaveBeenCalledTimes(1);
  });

  it("isn't asked about a change that doesn't open the signup", async () => {
    const later = hoursFromNow(24).toISOString();
    const [expired, open, shut, unpublished] = [
      await published(),
      await published(hoursFromNow(1)),
      await published(),
      await draft(),
    ];
    await db.update(signups).set({ status: 'closed' }).where(eq(signups.id, shut));
    const seen = refusing();
    for (const [id, change] of [
      [expired, { title: 'Fruit duty', settings: { sendReminders: false } }],
      // Still in the past.
      [expired, { closesAt: hoursFromNow(-2).toISOString() }],
      [open, { closesAt: later }],
      [open, { closesAt: null }],
      [shut, { closesAt: later }],
      [unpublished, { closesAt: later }],
    ] as const) {
      expect((await updateSignup(db, actor, id, change)).ok).toBe(true);
    }
    expect(seen).toEqual([]);
  });

  it('reads nothing more for a site with no rule', async () => {
    const id = await published();
    fieldReads.count = 0;
    expect((await updateSignup(db, actor, id, { closesAt: null })).ok).toBe(true);
    expect(fieldReads.count).toBe(0);
  });

  it('answers the REST API and an AI assistant as a reopen does', async () => {
    const id = await published();
    refusing();
    const patched = await patchSignup(
      new NextRequest(`http://localhost/api/signups/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ closesAt: null }),
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(patched.status).toBe(409);
    expect(await patched.json()).toEqual({ error: CONFLICT });

    const client = await connectTestClient(await contextForOrganizer(db, organizerId), TOOLS);
    const result = await client.callTool({
      name: 'update_signup',
      arguments: { signupId: id, closesAt: null },
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({ error: CONFLICT });
  });
});

describe("a site's rule for publishing, from each way in (db)", () => {
  it('answers 409 from the REST API', async () => {
    const [toPublish, toReopen] = [await draft(), await closed()];
    refusing();
    const publish = await post(postPublish, toPublish, 'publish');
    expect(publish.status).toBe(409);
    expect(await publish.json()).toEqual({ error: CONFLICT });
    const reopen = await post(postReopen, toReopen, 'reopen');
    expect(reopen.status).toBe(409);
    expect(await reopen.json()).toEqual({ error: CONFLICT });
  });

  it('answers an AI assistant with the same error', async () => {
    const [toPublish, toReopen] = [await draft(), await closed()];
    refusing();
    const client = await connectTestClient(await contextForOrganizer(db, organizerId), TOOLS);
    for (const [name, signupId] of [
      ['publish_signup', toPublish],
      ['reopen_signup', toReopen],
    ] as const) {
      const result = await client.callTool({ name, arguments: { signupId } });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toEqual({ error: CONFLICT });
    }
    expect(await statusOf(toPublish)).toBe('draft');
    expect(await statusOf(toReopen)).toBe('closed');
  });

  it("opens Publish's panel in the web app, with the site's words and link", async () => {
    const id = await draft();
    refusing();
    expect(await publishAction(id)).toEqual({
      check: { kind: 'site' },
      copy: {
        title: 'Add a venue first',
        text: '2 slots have no venue.',
        fix: 'Add a venue',
        secondary: 'Later',
      },
      target: null,
      href: '/app/venues',
    });
    expect(await statusOf(id)).toBe('draft');
    expect(revalidatePath).not.toHaveBeenCalled();
    // Once, from the service.
    expect(await recorded(id)).toHaveLength(1);
  });

  it("gives Reopen the site's words and link as its refusal", async () => {
    const id = await closed();
    refusing();
    const answer = await reopenAction(id);
    const html = renderToStaticMarkup(answer?.error);
    expect(html).toMatch(
      /^<p[^>]*>Add a venue first<\/p><p[^>]*>2 slots have no venue\.<\/p><a href="\/app\/venues"[^>]*>Add a venue<\/a>$/,
    );
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('says the general line for a reason the site has no words for', async () => {
    const [toPublish, toReopen] = [await draft(), await closed()];
    refusing({ ...REFUSAL, reason: 'site.not_today' });
    expect(await publishAction(toPublish)).toEqual({ error: "Couldn't publish. Try again." });
    expect(await reopenAction(toReopen)).toEqual({
      error: "Couldn't reopen the signup. Try again.",
    });
  });
});

describe("an answer given in Publish's panel (db)", () => {
  const ASKING: PublishRefusal = { ...REFUSAL, href: undefined };
  const answering = (answer: string) => {
    const form = new FormData();
    form.set('answer', answer);
    return form;
  };
  /** A rule that refuses until an answer is given, and the answers it was given. */
  function asks(give: PublishAnswers['give'] = async () => ok({})) {
    let answered = false;
    site.rule = async () => (answered ? null : ASKING);
    const given = vi.fn<PublishAnswers['give']>(async (...args) => {
      const result = await give(...args);
      answered = result.ok;
      return result;
    });
    site.answers = { buttons: { no_venue: ['action', 'dismiss'] }, give: given };
    return given;
  }

  it('is offered by the buttons the site names, and given to the site, then publishes', async () => {
    const id = await draft();
    const given = asks();
    const asked = await publishAction(id, new FormData());
    expect(asked).toMatchObject({
      copy: { fix: 'Add a venue', secondary: 'Later' },
      answers: { fix: 'no_venue.action', secondary: 'no_venue.dismiss' },
    });
    expect(given).not.toHaveBeenCalled();

    expect(await publishAction(id, answering('no_venue.dismiss'))).toEqual({ published: true });
    expect(given.mock.calls.map(([, answer]) => answer)).toEqual([
      { signupId: id, name: 'no_venue', button: 'dismiss', organizer: actor },
    ]);
    expect(await statusOf(id)).toBe('open');
  });

  it('can go to a page of the site instead, and the signup stays a draft', async () => {
    const id = await draft();
    asks(async () => ok({ goTo: '/app/venues' }));
    await expect(publishAction(id, answering('no_venue.action'))).rejects.toThrow(
      'redirected to /app/venues',
    );
    expect(await statusOf(id)).toBe('draft');
    // What was answered shows when they come back.
    expect(revalidatePath).toHaveBeenCalledWith(`/app/signups/${id}`, 'layout');

    asks(async () => ok({ goTo: 'https://elsewhere.example/venues' }));
    await expect(publishAction(id, answering('no_venue.action'))).rejects.toThrow('goTo');
  });

  it('says why when the site refuses the answer, and publishes nothing', async () => {
    const id = await draft();
    asks(async () => err(serviceError('conflict', 'taken', { details: {} })));
    expect(await publishAction(id, answering('no_venue.action'))).toEqual({
      error: expect.any(String),
    });
    expect(await statusOf(id)).toBe('draft');
  });

  it("isn't given one that no button sends, or for a signup it can't be for", async () => {
    const [id, open] = [await draft(), await published(null)];
    const given = asks();
    for (const sent of ['no_venue.other', 'elsewhere.action', '']) {
      expect(await publishAction(id, answering(sent))).toMatchObject({ check: { kind: 'site' } });
    }
    // Open already: Publish says it changed, as it does without an answer.
    expect(await publishAction(open, answering('no_venue.action'))).toHaveProperty('error');
    session.actor = { ...actor, workspaceRoles: { [workspaceId]: 'viewer' } };
    expect(await publishAction(id, answering('no_venue.action'))).toHaveProperty('error');
    expect(given).not.toHaveBeenCalled();
  });

  it("keeps the site's question out of what API callers are told", async () => {
    const id = await draft();
    asks();
    const refused = await (await post(postPublish, id, 'publish')).json();
    expect(refused.error.details).toEqual({ reason: 'site.no_venue', values: { count: 2 } });
  });
});
