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
import { OTHER_LANGUAGE, OTHER_LOCALE } from '@/i18n/testing/locales';
import { ship } from '@/i18n/testing/ship';
import { getEnv, resetEnvCache } from '@/lib/env';
import { makeId } from '@/lib/ids';
import { MAGIC_COMPOSE_BUCKET, PROMPT_MAX_LENGTH } from '@/lib/magic-compose/limits';
import type { ChatMessage } from '@/lib/magic-compose/prompt';
import type { FollowUp } from '@/lib/magic-compose/questions';
import type { Actor } from '@/lib/policy';
import { chargeRateLimit, RateLimits } from '@/lib/rate-limit';
import { err, ok } from '@/lib/result';
import { POST } from './route';

// The questions round through the real route: the session and the model are
// stubbed, the quota, the signup and its rows are real.

const session = vi.hoisted(() => ({
  actor: { kind: 'anonymous' } as Actor,
  workspaceId: '',
  locale: null as string | null,
}));
vi.mock('@/auth/session', async () => {
  const { sessionOf } = await import('@/auth/testing/session');
  return {
    getOrganizerSession: async () =>
      sessionOf(session.actor as Actor | undefined, {
        defaultWorkspaceId: session.workspaceId,
        locale: session.locale,
      }),
  };
});
vi.mock('@/lib/env', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/env')>()),
  magicComposeEnabled: () => true,
}));

// Each test queues the model's replies; every call is kept so a test can
// count them and read what the model was sent.
const llm = vi.hoisted(() => ({
  replies: [] as unknown[],
  calls: [] as Array<{ messages: ChatMessage[]; options?: { timeoutMs?: number } }>,
  /** Called on each model call, for a test that moves the clock on. */
  onCall: undefined as (() => void) | undefined,
}));
vi.mock('@/lib/magic-compose/llm-client', () => ({
  defaultLlmClient: () => ({
    async generateDraft(
      messages: ChatMessage[],
      _signal?: AbortSignal,
      options?: { timeoutMs?: number },
    ) {
      llm.calls.push({ messages, ...(options ? { options } : {}) });
      llm.onCall?.();
      return llm.replies.shift() ?? err({ code: 'upstream', message: 'no reply queued' });
    },
  }),
}));

const QUESTIONS = {
  questions: {
    topics: ['what', 'when', 'how_many'],
    whatOptions: ['Bake something to sell', 'Staff the table', 'Set up or clean up'],
  },
};

const DRAFT = {
  title: 'Bake sale',
  description: 'Saturday morning in the school hall.',
  fields: [{ ref: 'job', label: 'Job', fieldType: 'text' }],
  slots: [
    { values: { job: 'Bake something to sell' }, capacity: null },
    { values: { job: 'Staff the table' }, capacity: 2 },
  ],
};

const ANSWERS: FollowUp = {
  what: { picked: ['Bake something to sell', 'Staff the table'], added: [] },
  when: { kind: 'one_day', date: '2026-11-14', from: '09:00', to: '13:00' },
  howMany: [null, 2],
};

const NOTHING_ANSWERED: FollowUp = {
  what: { picked: [], added: [] },
  when: { kind: 'not_decided' },
};

/** Questions the page can't ask: neither what nor when. */
const CANT_ASK = {
  questions: { topics: ['how_many'], whatOptions: QUESTIONS.questions.whatOptions },
};

/** The first call's retry line, after the description. */
const REPLY_NOW =
  /^Bake sale\n\nReply with a draft or a refusal now: questions can't be answered here\. Use a TBD: placeholder for anything missing\.$/;

let organizerId: string;
let workspaceId: string;

beforeEach(async () => {
  llm.replies = [];
  llm.calls = [];
  llm.onCall = undefined;
  session.locale = null;
  const db = getDb();
  organizerId = makeId('org');
  workspaceId = makeId('ws');
  const slug = `mcq-${workspaceId.slice(-8).toLowerCase()}`;
  await db.transaction(async (tx) => {
    await tx.insert(organizers).values({ id: organizerId, email: `${slug}@example.test` });
    await tx.insert(workspaces).values({
      id: workspaceId,
      slug,
      name: 'Magic Compose Questions Test',
      type: 'personal',
      plan: 'free',
    });
    await tx.insert(workspaceMembers).values({
      id: makeId('mem'),
      workspaceId,
      organizerId,
      role: 'owner',
      status: 'active',
    });
  });
  session.actor = {
    kind: 'organizer',
    id: organizerId,
    email: `${slug}@example.test`,
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'owner' },
  };
  session.workspaceId = workspaceId;
});

afterEach(async () => {
  const db = getDb();
  await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
  await db.delete(organizers).where(eq(organizers.id, organizerId));
  await db
    .delete(rateLimits)
    .where(and(eq(rateLimits.bucket, MAGIC_COMPOSE_BUCKET), eq(rateLimits.subject, organizerId)));
});

function compose(body: unknown, init: { signal?: AbortSignal } = {}) {
  return POST(
    new NextRequest('http://localhost/api/signups/magic-compose', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      ...init,
    }),
  );
}

/** How many of this hour's drafts the organizer has used. */
async function quotaUsed(): Promise<number> {
  const rows = await getDb()
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(and(eq(rateLimits.bucket, MAGIC_COMPOSE_BUCKET), eq(rateLimits.subject, organizerId)));
  return rows.reduce((sum, r) => sum + r.count, 0);
}

async function signupsMade(): Promise<number> {
  const rows = await getDb()
    .select({ id: signups.id })
    .from(signups)
    .where(eq(signups.workspaceId, workspaceId));
  return rows.length;
}

/** The workspace's Magic Compose telemetry rows, oldest first. */
/** The questions round's own rows; #525's magic_compose.failed has its own tests. */
async function composeRows() {
  return getDb()
    .select({
      eventType: activity.eventType,
      actorType: activity.actorType,
      actorId: activity.actorId,
      signupId: activity.signupId,
      payload: activity.payload,
    })
    .from(activity)
    .where(
      and(
        eq(activity.workspaceId, workspaceId),
        inArray(activity.eventType, ['magic_compose.asked', 'magic_compose.answered']),
      ),
    )
    .orderBy(activity.occurredAt);
}

/** The user message of the model's nth call. */
function sent(n: number): string {
  return llm.calls[n]?.messages.find((m) => m.role === 'user')?.content ?? '';
}

/** The system prompt of the model's nth call. */
function system(n: number): string {
  return llm.calls[n]?.messages.find((m) => m.role === 'system')?.content ?? '';
}

describe('POST /api/signups/magic-compose: questions and follow-ups (db)', () => {
  it('answers a name-only prompt with the questions, and makes no signup', async () => {
    llm.replies = [ok(QUESTIONS)];
    const res = await compose({ prompt: 'Bake sale' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: QUESTIONS });
    expect(await signupsMade()).toBe(0);
    expect(llm.calls).toHaveLength(1);
    expect(await quotaUsed()).toBe(1);
  });

  it('shows the first four of five options, in one call', async () => {
    const whatOptions = ['Bake', 'Staff the table', 'Set up', 'Clean up', 'Bring drinks'];
    llm.replies = [ok({ questions: { topics: ['what'], whatOptions } })];
    const res = await compose({ prompt: 'Bake sale' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      data: { questions: { topics: ['what'], whatOptions: whatOptions.slice(0, 4) } },
    });
    expect(llm.calls).toHaveLength(1);
  });

  it('drops an option offered twice, in one call', async () => {
    llm.replies = [
      ok({
        questions: {
          topics: ['what', 'when'],
          whatOptions: ['Bake something to sell', 'Staff the table', 'bake  something to sell'],
        },
      }),
    ];
    const res = await compose({ prompt: 'Bake sale' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { questions: { whatOptions: string[] } } };
    expect(body.data.questions.whatOptions).toEqual(['Bake something to sell', 'Staff the table']);
    expect(llm.calls).toHaveLength(1);
  });

  it('shows questions about when, with what the description names, in one call', async () => {
    const known = { questions: { topics: ['when', 'how_many'], whatOptions: ['Bring snacks'] } };
    llm.replies = [ok(known)];
    const res = await compose({ prompt: 'Snack sign up' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: known });
    expect(await signupsMade()).toBe(0);
    expect(llm.calls).toHaveLength(1);
    expect(await quotaUsed()).toBe(1);
  });

  it('retries once when the first call asks neither what nor when, and saves the draft', async () => {
    llm.replies = [ok(CANT_ASK), ok(DRAFT)];
    const res = await compose({ prompt: 'Bake sale' });
    expect(res.status).toBe(200);
    expect(await signupsMade()).toBe(1);
    expect(llm.calls).toHaveLength(2);
    expect(await quotaUsed()).toBe(1);
    expect(sent(1)).toMatch(REPLY_NOW);
    // The same system prompt, and what's left of the one budget.
    expect(llm.calls[1]?.messages[0]).toEqual(llm.calls[0]?.messages[0]);
    expect(llm.calls[0]?.options).toBeUndefined();
    const retryMs = llm.calls[1]?.options?.timeoutMs ?? 0;
    expect(retryMs).toBeGreaterThan(15_000);
    expect(retryMs).toBeLessThanOrEqual(getEnv().LLM_TIMEOUT_MS);
  });

  it('shows questions with an unknown topic or a blank option dropped, in one call', async () => {
    llm.replies = [ok({ questions: { topics: ['what', 'where'], whatOptions: ['A', ' ', 'B'] } })];
    const res = await compose({ prompt: 'Bake sale' });
    const body = (await res.json()) as { data: { questions: unknown } };
    expect(body.data.questions).toEqual({ topics: ['what'], whatOptions: ['A', 'B'] });
    expect(llm.calls).toHaveLength(1);
  });

  it.each([
    ['with only an unknown topic', { topics: ['where'], whatOptions: ['A', 'B'] }],
    ['with one usable option', { topics: ['what'], whatOptions: ['A', ' '] }],
  ])('retries once when the first call asks %s', async (_name, questions) => {
    llm.replies = [ok({ questions }), ok(DRAFT)];
    const res = await compose({ prompt: 'Bake sale' });
    expect(res.status).toBe(200);
    expect(llm.calls).toHaveLength(2);
    expect(await signupsMade()).toBe(1);
  });

  it('shows the questions when the retry after one option asks properly', async () => {
    llm.replies = [
      ok({ questions: { topics: ['what'], whatOptions: ['Bake something to sell'] } }),
      ok(QUESTIONS),
    ];
    const res = await compose({ prompt: 'Bake sale' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: QUESTIONS });
    expect(llm.calls).toHaveLength(2);
    expect(await signupsMade()).toBe(0);
    expect(await quotaUsed()).toBe(1);
  });

  it('says the draft didn’t match when the retry is the wrong shape too', async () => {
    llm.replies = [ok(CANT_ASK), ok(CANT_ASK), ok(DRAFT)];
    const res = await compose({ prompt: 'Bake sale' });
    expect(res.status).toBe(500);
    const body = (await res.json()) as {
      error: { message: string; details: { reason: string } };
    };
    expect(body.error.message).toBe('AI draft did not match expected shape');
    expect(body.error.details.reason).toBe('draft_invalid');
    expect(llm.calls).toHaveLength(2);
    expect(await quotaUsed()).toBe(1);
    expect(await signupsMade()).toBe(0);
  });

  it('skips the first call’s retry when the organizer has already left', async () => {
    llm.replies = [ok(CANT_ASK), ok(DRAFT)];
    const controller = new AbortController();
    controller.abort();
    const res = await compose({ prompt: 'Bake sale' }, { signal: controller.signal });
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toBe('request cancelled');
    expect(llm.calls).toHaveLength(1);
  });

  it('drafts from a follow-up, sending the model the description and the answers', async () => {
    llm.replies = [ok(DRAFT)];
    const res = await compose({ prompt: 'Bake sale', followUp: ANSWERS });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { id: string; summary: { slotsAdded: number } } };
    expect(body.data.summary.slotsAdded).toBe(2);
    expect(await signupsMade()).toBe(1);
    expect(llm.calls).toHaveLength(1);
    expect(sent(0)).toMatch(/^Bake sale\n\nAnswers to your questions:\n/);
    expect(sent(0)).toContain('- When: 2026-11-14, 09:00 to 13:00');
    expect(await quotaUsed()).toBe(1);
  });

  it('retries once when the answers get questions back, then says it couldn’t draft', async () => {
    llm.replies = [ok(QUESTIONS), ok(QUESTIONS)];
    const res = await compose({ prompt: 'Bake sale', followUp: ANSWERS });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: {
        code: 'invalid_input',
        message: "Couldn't draft from these answers. Add a little more, or fill it in by hand.",
        details: { reason: 'asked_again' },
      },
    });
    expect(llm.calls).toHaveLength(2);
    expect(sent(1)).toMatch(/questions can't be answered here\. Use a TBD: placeholder/);
    // The retry gets what's left of the one budget, never a fresh one.
    expect(llm.calls[0]?.options).toBeUndefined();
    const retryMs = llm.calls[1]?.options?.timeoutMs ?? 0;
    expect(retryMs).toBeGreaterThan(15_000);
    expect(retryMs).toBeLessThanOrEqual(getEnv().LLM_TIMEOUT_MS);
    expect(await quotaUsed()).toBe(1);
    expect(await signupsMade()).toBe(0);
  });

  it.each([
    ['about less than the first time', { questions: { topics: ['when'], whatOptions: [] } }],
    ['beside half a draft', { ...DRAFT, questions: QUESTIONS.questions }],
  ])('retries when the answers get questions back %s', async (_name, again) => {
    llm.replies = [ok(again), ok(DRAFT)];
    const res = await compose({ prompt: 'Bake sale', followUp: ANSWERS });
    expect(res.status).toBe(200);
    expect(llm.calls).toHaveLength(2);
    expect(await signupsMade()).toBe(1);
  });

  it('drafts in one call when the draft carries a null questions key', async () => {
    llm.replies = [ok({ ...DRAFT, questions: null })];
    const res = await compose({ prompt: 'Bake sale', followUp: ANSWERS });
    expect(res.status).toBe(200);
    expect(llm.calls).toHaveLength(1);
    expect(await signupsMade()).toBe(1);
  });

  it('says it couldn’t draft when the retry asks again in another shape', async () => {
    llm.replies = [ok(QUESTIONS), ok({ questions: { topics: ['when'] } })];
    const res = await compose({ prompt: 'Bake sale', followUp: ANSWERS });
    const body = (await res.json()) as { error: { details: unknown } };
    expect(body.error.details).toEqual({ reason: 'asked_again' });
    expect(llm.calls).toHaveLength(2);
  });

  it('reports a retry that runs out of time as a timeout', async () => {
    llm.replies = [ok(QUESTIONS), err({ code: 'timeout', message: 'LLM request timed out' })];
    const res = await compose({ prompt: 'Bake sale', followUp: ANSWERS });
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toBe('AI drafting timed out. Try a simpler prompt.');
    expect(llm.calls).toHaveLength(2);
    expect(await quotaUsed()).toBe(1);
  });

  it('with nothing answered, says to try again or fill it in by hand', async () => {
    llm.replies = [ok(QUESTIONS), ok(QUESTIONS)];
    const res = await compose({ prompt: 'Bake sale', followUp: NOTHING_ANSWERED });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { message: string; details: unknown } };
    expect(body.error.message).toBe("Couldn't draft this. Try again, or fill it in by hand.");
    expect(body.error.details).toEqual({ reason: 'asked_again' });
  });

  it('drafts when the retry comes back with a draft', async () => {
    llm.replies = [ok(QUESTIONS), ok(DRAFT)];
    const res = await compose({ prompt: 'Bake sale', followUp: ANSWERS });
    expect(res.status).toBe(200);
    expect(await signupsMade()).toBe(1);
    expect(llm.calls).toHaveLength(2);
    expect(await quotaUsed()).toBe(1);
  });

  it('reports a refusal after the answers as a refusal', async () => {
    llm.replies = [ok({ refusalReason: 'That collects home addresses.' })];
    const res = await compose({ prompt: 'Bake sale', followUp: ANSWERS });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { message: string; details: unknown } };
    expect(body.error.message).toBe('That collects home addresses.');
    expect(body.error.details).toEqual({ reason: 'refusal' });
    expect(await signupsMade()).toBe(0);
  });

  it('skips the retry when the organizer has already left', async () => {
    llm.replies = [ok(QUESTIONS), ok(DRAFT)];
    const controller = new AbortController();
    controller.abort();
    const res = await compose(
      { prompt: 'Bake sale', followUp: ANSWERS },
      { signal: controller.signal },
    );
    const body = (await res.json()) as { error: { details: unknown } };
    expect(body.error.details).toEqual({ reason: 'asked_again' });
    expect(llm.calls).toHaveLength(1);
  });

  describe('when the first call used most of the budget', () => {
    // The clock moves on by `took` during the first model call.
    let took = 0;
    beforeEach(() => {
      const start = Date.now();
      let elapsed = 0;
      vi.spyOn(Date, 'now').mockImplementation(() => start + elapsed);
      llm.onCall = () => {
        if (llm.calls.length === 1) elapsed += took;
      };
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('skips the retry with under 15 seconds left, and says it couldn’t draft', async () => {
      took = getEnv().LLM_TIMEOUT_MS - 14_000;
      llm.replies = [ok(QUESTIONS), ok(DRAFT)];
      const res = await compose({ prompt: 'Bake sale', followUp: ANSWERS });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: { details: unknown } };
      expect(body.error.details).toEqual({ reason: 'asked_again' });
      expect(llm.calls).toHaveLength(1);
      expect(await signupsMade()).toBe(0);
    });

    it('still retries with 16 seconds left', async () => {
      took = getEnv().LLM_TIMEOUT_MS - 16_000;
      llm.replies = [ok(QUESTIONS), ok(DRAFT)];
      const res = await compose({ prompt: 'Bake sale', followUp: ANSWERS });
      expect(res.status).toBe(200);
      expect(llm.calls[1]?.options?.timeoutMs).toBe(16_000);
    });

    it('skips a first call’s retry with under 15 seconds left', async () => {
      took = getEnv().LLM_TIMEOUT_MS - 14_000;
      llm.replies = [ok(CANT_ASK), ok(DRAFT)];
      const res = await compose({ prompt: 'Bake sale' });
      expect(res.status).toBe(500);
      const body = (await res.json()) as {
        error: { message: string; details: { reason: string } };
      };
      expect(body.error.message).toBe('AI draft did not match expected shape');
      expect(body.error.details.reason).toBe('draft_invalid');
      expect(llm.calls).toHaveLength(1);
      expect(await signupsMade()).toBe(0);
    });

    it('still retries a first call with 16 seconds left', async () => {
      took = getEnv().LLM_TIMEOUT_MS - 16_000;
      llm.replies = [ok(CANT_ASK), ok(DRAFT)];
      const res = await compose({ prompt: 'Bake sale' });
      expect(res.status).toBe(200);
      expect(llm.calls[1]?.options?.timeoutMs).toBe(16_000);
    });

    describe('with a short LLM_TIMEOUT_MS', () => {
      const original = process.env.LLM_TIMEOUT_MS;
      beforeEach(() => {
        process.env.LLM_TIMEOUT_MS = '10000';
        resetEnvCache();
      });
      afterEach(() => {
        if (original === undefined) delete process.env.LLM_TIMEOUT_MS;
        else process.env.LLM_TIMEOUT_MS = original;
        resetEnvCache();
      });

      it('retries with half the budget left, rather than never', async () => {
        took = 4_000;
        llm.replies = [ok(QUESTIONS), ok(DRAFT)];
        const res = await compose({ prompt: 'Bake sale', followUp: ANSWERS });
        expect(res.status).toBe(200);
        expect(llm.calls[1]?.options?.timeoutMs).toBe(6_000);
      });

      it('skips it with less than half left', async () => {
        took = 6_000;
        llm.replies = [ok(QUESTIONS), ok(DRAFT)];
        const res = await compose({ prompt: 'Bake sale', followUp: ANSWERS });
        const body = (await res.json()) as { error: { details: unknown } };
        expect(body.error.details).toEqual({ reason: 'asked_again' });
        expect(llm.calls).toHaveLength(1);
      });
    });
  });

  it.each([
    [
      'a date that is not a real day',
      { when: { kind: 'one_day', date: '2026-02-30' } },
      'followUp.when.date',
      /real day/,
    ],
    [
      'times out of order',
      { when: { kind: 'one_day', date: '2026-11-14', from: '13:00', to: '09:00' } },
      'followUp.when.to',
      /end time must be after the start time/,
    ],
    [
      'a count that is not a whole number',
      { howMany: [null, 1.5] },
      'followUp.howMany.1',
      /whole numbers/,
    ],
  ])(
    'rejects answers with %s before the quota or the model',
    async (_name, change, field, message) => {
      const res = await compose({ prompt: 'Bake sale', followUp: { ...ANSWERS, ...change } });
      expect(res.status).toBe(400);
      const body = (await res.json()) as {
        error: { code: string; field: string; message: string; suggestion: string };
      };
      expect(body.error.code).toBe('invalid_input');
      expect(body.error.field).toBe(field);
      expect(body.error.message).toMatch(message);
      expect(body.error.suggestion).toBe(`Check the value of "${field}".`);
      expect(llm.calls).toHaveLength(0);
      expect(await quotaUsed()).toBe(0);
    },
  );

  it('rejects a prompt over the limit with a suggestion, and never echoes it back', async () => {
    const prompt = 'x'.repeat(PROMPT_MAX_LENGTH + 1);
    const res = await compose({ prompt });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: Record<string, unknown> };
    expect(body.error).toEqual({
      code: 'invalid_input',
      message: `Keep the description to ${PROMPT_MAX_LENGTH.toLocaleString('en-US')} characters or fewer.`,
      field: 'prompt',
      suggestion: 'Check the value of "prompt".',
    });
    expect(JSON.stringify(body)).not.toContain('x'.repeat(50));
    expect(llm.calls).toHaveLength(0);
    expect(await quotaUsed()).toBe(0);
  });
});

describe('POST /api/signups/magic-compose: the fallback language on every call (db)', () => {
  const writesIn = (name: string) =>
    `too short or too mixed to tell (a few names and dates), write in ${name}.`;

  // Another language shipped, for an organizer who saved it, so English can only come from a call
  // that wasn't told the organizer's language.
  beforeEach(() => {
    ship('participant', ['en', OTHER_LOCALE]);
    session.locale = OTHER_LOCALE;
  });

  it('tells the first call and its retry', async () => {
    llm.replies = [ok(CANT_ASK), ok(DRAFT)];
    expect((await compose({ prompt: 'Bake sale' })).status).toBe(200);
    expect(llm.calls).toHaveLength(2);
    expect(system(0)).toContain(writesIn(OTHER_LANGUAGE));
    expect(system(1)).toContain(writesIn(OTHER_LANGUAGE));
  });

  it('tells a follow-up and its retry', async () => {
    llm.replies = [ok(QUESTIONS), ok(DRAFT)];
    expect((await compose({ prompt: 'Bake sale', followUp: ANSWERS })).status).toBe(200);
    expect(llm.calls).toHaveLength(2);
    expect(system(0)).toContain(writesIn(OTHER_LANGUAGE));
    expect(system(1)).toContain(writesIn(OTHER_LANGUAGE));
  });
});

describe('POST /api/signups/magic-compose: what the activity log records (db)', () => {
  it('records magic_compose.asked, with the topics and how many options, for a first call that asked', async () => {
    llm.replies = [ok(QUESTIONS)];
    expect((await compose({ prompt: 'Bake sale' })).status).toBe(200);
    expect(await composeRows()).toEqual([
      {
        eventType: 'magic_compose.asked',
        actorType: 'organizer',
        actorId: organizerId,
        signupId: null,
        payload: { topics: ['what', 'when', 'how_many'], options: 3 },
      },
    ]);
  });

  it('records nothing for a first call that drafts', async () => {
    llm.replies = [ok(DRAFT)];
    expect(
      (await compose({ prompt: 'Bake sale on Saturday: bakers and two at the table' })).status,
    ).toBe(200);
    expect(await composeRows()).toEqual([]);
  });

  it('records one magic_compose.answered, as counts, for a follow-up that drafts', async () => {
    llm.replies = [ok(DRAFT)];
    expect((await compose({ prompt: 'Bake sale', followUp: ANSWERS })).status).toBe(200);
    expect(await composeRows()).toEqual([
      {
        eventType: 'magic_compose.answered',
        actorType: 'organizer',
        actorId: organizerId,
        signupId: null,
        payload: {
          answered: ['what', 'when'],
          skipped: [],
          picked: 2,
          added: 0,
          limits: 1,
          retried: false,
          gaveUp: false,
        },
      },
    ]);
  });

  it.each([
    ['questions, then a draft', [ok(QUESTIONS), ok(DRAFT)], { retried: true, gaveUp: false }],
    ['questions twice', [ok(QUESTIONS), ok(QUESTIONS)], { retried: true, gaveUp: true }],
    ['a refusal', [ok({ refusalReason: 'Not this one.' })], { retried: false, gaveUp: false }],
    ['an AI error', [err({ code: 'timeout', message: 'slow' })], { retried: false, gaveUp: false }],
  ])('records one row however a follow-up ends: %s', async (_name, replies, flags) => {
    llm.replies = replies;
    await compose({ prompt: 'Bake sale', followUp: ANSWERS });
    const rows = await composeRows();
    expect(rows.map((r) => r.eventType)).toEqual(['magic_compose.answered']);
    expect(rows[0]?.payload).toMatchObject(flags);
  });

  it('records gaveUp, and no retry, when there was no time for the retry', async () => {
    const start = Date.now();
    let elapsed = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => start + elapsed);
    llm.onCall = () => {
      elapsed += getEnv().LLM_TIMEOUT_MS - 1_000;
    };
    try {
      llm.replies = [ok(QUESTIONS)];
      await compose({ prompt: 'Bake sale', followUp: ANSWERS });
    } finally {
      vi.restoreAllMocks();
    }
    const rows = await composeRows();
    expect(rows.map((r) => r.payload)).toEqual([
      expect.objectContaining({ retried: false, gaveUp: true }),
    ]);
  });

  it('records no give-up for an organizer who had already left', async () => {
    llm.replies = [ok(QUESTIONS)];
    const controller = new AbortController();
    controller.abort();
    await compose({ prompt: 'Bake sale', followUp: ANSWERS }, { signal: controller.signal });
    const rows = await composeRows();
    expect(rows.map((r) => r.payload)).toEqual([
      expect.objectContaining({ retried: false, gaveUp: false }),
    ]);
  });

  it('records no magic_compose.asked when the organizer left before the questions came back', async () => {
    llm.replies = [ok(QUESTIONS)];
    const controller = new AbortController();
    controller.abort();
    await compose({ prompt: 'Bake sale' }, { signal: controller.signal });
    expect(await composeRows()).toEqual([]);
  });

  it('records nothing answered as every topic skipped', async () => {
    llm.replies = [ok(DRAFT)];
    await compose({ prompt: 'Bake sale', followUp: NOTHING_ANSWERED });
    const rows = await composeRows();
    expect(rows[0]?.payload).toEqual({
      answered: [],
      skipped: ['what', 'when'],
      picked: 0,
      added: 0,
      limits: 0,
      retried: false,
      gaveUp: false,
    });
  });

  it('records nothing for answers rejected before the quota', async () => {
    await compose({
      prompt: 'Bake sale',
      followUp: { ...ANSWERS, when: { kind: 'one_day', date: '2026-02-30' } },
    });
    expect(await composeRows()).toEqual([]);
  });

  it('records nothing for a follow-up turned away by the hourly quota', async () => {
    const policy = RateLimits.magicComposePerOrganizer;
    await chargeRateLimit(getDb(), policy, organizerId, policy.max);
    llm.replies = [ok(DRAFT)];
    expect((await compose({ prompt: 'Bake sale', followUp: ANSWERS })).status).toBe(429);
    expect(await composeRows()).toEqual([]);
  });

  it('never stores the description, the options or the answers', async () => {
    llm.replies = [ok(QUESTIONS), ok(DRAFT)];
    await compose({ prompt: 'Bake sale' });
    await compose({
      prompt: 'Bake sale',
      followUp: {
        ...ANSWERS,
        what: { ...ANSWERS.what, added: ['Bring lemonade'] },
        howMany: [null, 2, 4],
      },
    });
    const stored = JSON.stringify((await composeRows()).map((r) => r.payload));
    for (const text of ['Bake', 'Staff', 'Set up', 'lemonade', '2026-11-14', '09:00', '13:00']) {
      expect(stored).not.toContain(text);
    }
  });
});
