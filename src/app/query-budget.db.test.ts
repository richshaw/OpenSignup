import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import postgres from 'postgres';
import budgets from '../../budgets.json';
import { getDb, SESSION_SETTINGS } from '@/db/client';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { SESSION_MAX_AGE_SECONDS } from '@/auth/session-lifetime';
import { sessions } from '@/db/schema/auth';
import { participants } from '@/db/schema/participants';
import { rateLimits } from '@/db/schema/rate-limits';
import { workspaces } from '@/db/schema/workspaces';
import { getEnv } from '@/lib/env';
import { makeId } from '@/lib/ids';
import type { Actor } from '@/lib/policy';
import { RateLimits } from '@/lib/rate-limit';
import { COMMIT_COOKIE_NAME, serializeReturningCommits } from '@/lib/returning-participant';
import { commitToSlot } from '@/services/commitments';
import { createSignup, publishSignup } from '@/services/signups';
import { addSlot } from '@/services/slots';
import { POST as commitPost } from './api/slots/[id]/commitments/route';
import PublicSignupPage from './s/[slug]/page';
import PrintSheetPage from './s/[slug]/print/page';
import EmbeddedSignupPage from './s/[slug]/embed/page';

// Work handed to after() runs once the response has gone, so the participant
// never waits on it. It is left out of the count.
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: () => {},
}));

let cookieHeader = '';
vi.mock('next/headers', () => ({
  cookies: async () => {
    const { RequestCookies } = await import('next/dist/compiled/@edge-runtime/cookies');
    return new RequestCookies(new Headers({ cookie: cookieHeader }));
  },
  headers: async () => new Headers({ cookie: cookieHeader }),
}));

// Every statement the app sends goes through the client cached on globalThis,
// so swapping in one with a debug hook counts all of them, BEGIN and COMMIT
// included: each is a round trip to Postgres. The array-type lookup postgres.js
// runs once per new connection is left out, so the count doesn't depend on how
// warm the pool is.
let statements = 0;
const previousClient = globalThis.__signup_pg__;
const countingClient = postgres(getEnv().DATABASE_URL, {
  max: 4,
  prepare: false,
  connection: SESSION_SETTINGS,
  debug: (_connection, query) => {
    if (!query.includes('pg_catalog.pg_type')) statements += 1;
  },
});

async function countStatements(run: () => Promise<unknown>): Promise<number> {
  statements = 0;
  await run();
  return statements;
}

/** The idempotency key the sign-up form sends with every request: 128 random bits, as hex. */
function newKey(): string {
  return randomBytes(16).toString('hex');
}

function expectWithinBudget(name: keyof typeof budgets.queries, actual: number) {
  const budget = budgets.queries[name];
  const hint =
    actual > budget
      ? `${name} sends ${actual} statements to Postgres, over its budget of ${budget}. ` +
        'Cut one, or raise the budget in budgets.json and say why in the PR.'
      : `${name} sends ${actual} statements, under its budget of ${budget}. ` +
        `Lower the budget in budgets.json to ${actual} so it stays there.`;
  expect(actual, hint).toBe(budget);
}

describe('query budgets for the participant hot path (db)', () => {
  let workspaceId: string;
  let organizerId: string;
  let slug: string;
  let signupId: string;
  let slotId: string;
  let optionalEmailSlotId: string;
  let namesShown: { slug: string; slotId: string };
  // The sign-up request charges both commit limits. A fresh documentation
  // address each run keeps reruns clear of the per-IP limit, and afterAll
  // deletes both rows, since rate_limits has no tie to the workspace.
  const ip = `2001:db8::${Math.floor(Math.random() * 0xffff).toString(16)}`;
  const email = `sam-${makeId('par').slice(-8).toLowerCase()}@example.test`;

  beforeAll(async () => {
    globalThis.__signup_pg__ = countingClient;
    const db = getDb();
    organizerId = makeId('org');
    workspaceId = makeId('ws');
    const wsSlug = `qb-${workspaceId.slice(-8).toLowerCase()}`;
    await db.insert(organizers).values({ id: organizerId, email: `${wsSlug}@example.test` });
    await db.insert(workspaces).values({
      id: workspaceId,
      slug: wsSlug,
      name: 'Query budget test',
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
    const actor: Actor = {
      kind: 'organizer',
      id: organizerId,
      email: `${wsSlug}@example.test`,
      workspaceIds: [workspaceId],
      workspaceRoles: { [workspaceId]: 'owner' },
    };
    async function publishedWithSlot(settings: {
      requireEmail?: boolean;
      showNamesAndNotes?: boolean;
    }) {
      const signup = await createSignup(db, actor, workspaceId, {
        title: 'Query budget test',
        description: '',
        tags: [],
        visibility: 'unlisted' as const,
        settings,
      });
      if (!signup.ok) throw new Error(signup.error.message);
      const slot = await addSlot(db, actor, signup.value.id, { values: {}, capacity: 50 });
      if (!slot.ok) throw new Error(slot.error.message);
      const published = await publishSignup(db, actor, signup.value.id);
      if (!published.ok) throw new Error(published.error.message);
      return { id: signup.value.id, slug: signup.value.slug, slotId: slot.value.id };
    }
    ({ id: signupId, slug, slotId } = await publishedWithSlot({}));
    optionalEmailSlotId = (await publishedWithSlot({ requireEmail: false })).slotId;
    namesShown = await publishedWithSlot({ showNamesAndNotes: true });
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    await db.delete(organizers).where(eq(organizers.id, organizerId));
    for (const [policy, subject] of [
      [RateLimits.commitmentPerIp, ip],
      [RateLimits.commitmentPerEmail, email],
    ] as const) {
      await db
        .delete(rateLimits)
        .where(and(eq(rateLimits.bucket, policy.bucket), eq(rateLimits.subject, subject)));
    }
    globalThis.__signup_pg__ = previousClient;
    await countingClient.end();
  });

  // Both GET /s/[slug] cases count the page alone, called directly. Under
  // vitest React's cache() runs every call, and generateMetadata, the layouts
  // and the not-found page (which Next renders on every request, not only a
  // 404) don't render. In a request, whatever else reads the signup by its
  // slug goes through the same cached loaders (loadPublicSignup, and
  // loadSignupRowBySlug under it), so it adds no statement and the page's
  // count is the request's. signups.cached.test.ts checks that the page gets
  // its row that way, not-found.test.tsx that the not-found page does, and
  // s/[slug]/layout.test.tsx that the layout (its <html lang>, og:locale and
  // footer) does, so a second read can't creep in unseen here.
  it('GET /s/[slug], for a returning participant', async () => {
    const committed = await commitToSlot(getDb(), slotId, {
      name: 'Pat Example',
      email: `pat-${makeId('par').slice(-8).toLowerCase()}@example.test`,
      quantity: 1,
    });
    if (!committed.ok) throw new Error(committed.error.message);
    cookieHeader = `${COMMIT_COOKIE_NAME}=${serializeReturningCommits([
      {
        commitmentId: committed.value.commitment.id,
        token: committed.value.editToken,
        signupId: committed.value.commitment.signupId,
      },
    ])}`;

    let page: unknown;
    const count = await countStatements(async () => {
      page = await PublicSignupPage({
        params: Promise.resolve({ slug }),
        searchParams: Promise.resolve({}),
      });
    });
    // A participant gets no organizer strip.
    expect((page as { props: { children: unknown[] } }).props.children[0]).toBeNull();
    expectWithinBudget('GET /s/[slug]', count);
  });

  // Names and notes come in the query that counts the places, so a page that
  // lists them costs what one that doesn't does.
  it('GET /s/[slug], on a signup that shows names and notes', async () => {
    const committed = await commitToSlot(getDb(), namesShown.slotId, {
      name: 'Pat Example',
      email: `pat-${makeId('par').slice(-8).toLowerCase()}@example.test`,
      notes: 'Bringing the trifle',
      quantity: 1,
    });
    if (!committed.ok) throw new Error(committed.error.message);
    // A returning participant, as in the first case, so the counts compare.
    cookieHeader = `${COMMIT_COOKIE_NAME}=${serializeReturningCommits([
      {
        commitmentId: committed.value.commitment.id,
        token: committed.value.editToken,
        signupId: committed.value.commitment.signupId,
      },
    ])}`;
    const count = await countStatements(async () => {
      await PublicSignupPage({
        params: Promise.resolve({ slug: namesShown.slug }),
        searchParams: Promise.resolve({}),
      });
    });
    expectWithinBudget('GET /s/[slug]', count);
  });

  // A visitor without a session cookie costs the session read nothing (the
  // case above); an organizer opening their own signup's link pays for it, and
  // gets the organizer strip.
  it('GET /s/[slug], signed in as its organizer', async () => {
    const sessionToken = randomBytes(32).toString('hex');
    await getDb()
      .insert(sessions)
      // Signed in just now, so Auth.js has no reason to push the expiry on
      // (it does that at most once a day) and the count is the read alone.
      .values({
        sessionToken,
        userId: organizerId,
        expires: new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000),
      });
    cookieHeader = `authjs.session-token=${sessionToken}`;

    let page: unknown;
    const count = await countStatements(async () => {
      page = await PublicSignupPage({
        params: Promise.resolve({ slug }),
        searchParams: Promise.resolve({}),
      });
    });
    cookieHeader = '';
    // The page is a fragment: the organizer strip, then <main>.
    const strip = (page as { props: { children: ({ props: Record<string, unknown> } | null)[] } })
      .props.children[0];
    expect(strip?.props.signupId).toBe(signupId);
    expectWithinBudget('GET /s/[slug], signed in as its organizer', count);
  });

  // The sheet an organizer prints, counted as the page is: its layout and
  // metadata read the signup through the same cached loader. Anyone with the
  // link can open it, and it reads no cookie, so a visitor and the organizer
  // cost the same.
  it('GET /s/[slug]/print', async () => {
    let page: unknown;
    const count = await countStatements(async () => {
      page = await PrintSheetPage({ params: Promise.resolve({ slug }) });
    });
    expect((page as { props: { url: string } }).props.url).toMatch(new RegExp(`/s/${slug}$`));
    expectWithinBudget('GET /s/[slug]/print', count);
  });

  // The sheet another website shows in a frame, counted as the page is. It
  // reads no cookie and no session, so a returning participant, a visitor and
  // the organizer cost the same: a cookie here, which the embed never reads,
  // shows that.
  it('GET /s/[slug]/embed', async () => {
    cookieHeader = `${COMMIT_COOKIE_NAME}=whatever`;
    let page: unknown;
    const count = await countStatements(async () => {
      page = await EmbeddedSignupPage({ params: Promise.resolve({ slug }) });
    });
    cookieHeader = '';
    expect((page as { props: { lang: string } }).props.lang).toBeTruthy();
    expectWithinBudget('GET /s/[slug]/embed', count);
  });

  it('POST /api/slots/[id]/commitments, for a new participant', async () => {
    const req = new NextRequest(`http://localhost/api/slots/${slotId}/commitments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({ name: 'Sam Example', email, quantity: 1, idempotencyKey: newKey() }),
    });
    let status = 0;
    const count = await countStatements(async () => {
      const res = await commitPost(req, { params: Promise.resolve({ id: slotId }) });
      status = res.status;
    });
    expect(status).toBe(200);
    expectWithinBudget('POST /api/slots/[id]/commitments', count);
  });

  // No per-address limit to charge and no one to look up by email, on a
  // signup that makes the email optional.
  it('POST /api/slots/[id]/commitments, without an email', async () => {
    const req = new NextRequest(`http://localhost/api/slots/${optionalEmailSlotId}/commitments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({
        name: 'Robin Example',
        email: '',
        quantity: 1,
        idempotencyKey: newKey(),
      }),
    });
    let status = 0;
    let participantId = '';
    const count = await countStatements(async () => {
      const res = await commitPost(req, { params: Promise.resolve({ id: optionalEmailSlotId }) });
      status = res.status;
      participantId = (await res.json()).data.commitment.participantId;
    });
    expect(status).toBe(200);
    const [person] = await getDb()
      .select({ email: participants.email })
      .from(participants)
      .where(eq(participants.id, participantId));
    expect(person).toEqual({ email: null });
    expectWithinBudget('POST /api/slots/[id]/commitments, without an email', count);
  });
});
