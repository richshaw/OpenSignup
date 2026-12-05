import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { signups } from '@/db/schema/signups';
import { slots } from '@/db/schema/slots';
import { workspaces } from '@/db/schema/workspaces';
import { getEmailTransport } from '@/email';
import { resetEnvCache } from '@/lib/env';
import { makeId } from '@/lib/ids';
import { log } from '@/lib/log';
import type { Actor } from '@/lib/policy';
import { defaultTemplate } from '@/lib/signup-templates';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { ship } from '@/i18n/testing/ship';
import { getTestTranslator } from '@/i18n/testing/translator';
import { getTranslator } from '@/i18n/translator';
import { copySignup } from '@/services/copy-signup';
import { createSignup, deleteSignup, publishSignup } from '@/services/signups';
import { dispatchDraftNudges, selectDueDraftNudges, sendDraftNudgeJob } from './draft-nudges';
import { QUEUES } from './queue-names';

// pg-boss, as the dispatch scan sees it: a stand-in that records each job it
// is sent, so a test can see what a scan queues with no worker running.
const queue = vi.hoisted(() => ({ send: vi.fn(async (..._job: unknown[]) => 'job-id') }));
vi.mock('./queue', () => ({ getBoss: async () => ({ send: queue.send }) }));

// Every test here but the switch's own expects the draft email on, as it is
// with ORGANIZER_EMAILS unset, whatever a developer's .env.local says.
const developerOrganizerEmails = process.env.ORGANIZER_EMAILS;
beforeAll(() => {
  delete process.env.ORGANIZER_EMAILS;
  resetEnvCache();
});
afterAll(() => {
  if (developerOrganizerEmails === undefined) delete process.env.ORGANIZER_EMAILS;
  else process.env.ORGANIZER_EMAILS = developerOrganizerEmails;
  resetEnvCache();
});

interface Fixture {
  db: Db;
  workspaceId: string;
  organizerId: string;
  email: string;
  actor: Extract<Actor, { kind: 'organizer' }>;
}

async function setupWorkspace(): Promise<Fixture> {
  const db = getDb();
  const organizerId = makeId('org');
  const workspaceId = makeId('ws');
  const slug = `nudge-${workspaceId.slice(-8).toLowerCase()}`;
  const email = `${slug}@example.test`;

  await db.transaction(async (tx) => {
    await tx.insert(organizers).values({ id: organizerId, email, name: 'Draft Email Org' });
    await tx.insert(workspaces).values({
      id: workspaceId,
      slug,
      name: 'Draft Email Workspace',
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

  return {
    db,
    workspaceId,
    organizerId,
    email,
    actor: {
      kind: 'organizer',
      id: organizerId,
      email,
      workspaceIds: [workspaceId],
      workspaceRoles: { [workspaceId]: 'owner' },
    },
  };
}

async function teardown(fx: Fixture) {
  // Workspace first: it cascades the signups, their slots and their activity,
  // which is what still references the organizer.
  await fx.db.delete(workspaces).where(eq(workspaces.id, fx.workspaceId));
  await fx.db.delete(activity).where(eq(activity.actorId, fx.organizerId));
  await fx.db.delete(organizers).where(eq(organizers.id, fx.organizerId));
}

interface DraftOptions {
  /** Hours ago the draft was started. Defaults to 4: due. */
  startedHoursAgo?: number;
  /** Whether its slot has a value. Defaults to true. */
  filled?: boolean;
  /** The template the draft was made from. Defaults to the manual form's. */
  templateId?: string;
  /** Made through a connected app's token, as the MCP tools do. */
  viaClientId?: string;
}

/** The manual form's two fields, What and Date. */
const DEFAULT_FIELDS = defaultTemplate(getTestTranslator('participant.defaults')).fields;

/**
 * A draft with the manual form's two fields (What, Date) and one slot, then
 * moved back in time by rewriting created_at, so each test places itself
 * relative to the delay and the 48-hour bound.
 */
async function makeDraft(fx: Fixture, title: string, opts: DraftOptions = {}): Promise<string> {
  const created = await createSignup(
    fx.db,
    opts.viaClientId ? { ...fx.actor, via: { clientId: opts.viaClientId } } : fx.actor,
    fx.workspaceId,
    { title, description: '', tags: [], visibility: 'unlisted', settings: {} },
    {
      template: {
        id: opts.templateId ?? 'default',
        fields: DEFAULT_FIELDS,
        slots: [
          {
            capacity: 3,
            values: opts.filled === false ? {} : { what: 'Fruit and water', date: '2030-04-06' },
          },
        ],
      },
    },
  );
  if (!created.ok) throw new Error(`createSignup failed: ${created.error.message}`);
  await fx.db
    .update(signups)
    .set({
      createdAt: sql`now() - make_interval(mins => ${Math.round((opts.startedHoursAgo ?? 4) * 60)})`,
    })
    .where(eq(signups.id, created.value.id));
  return created.value.id;
}

async function sentRows(db: Db, signupId: string) {
  return db
    .select({ actorType: activity.actorType, actorId: activity.actorId, payload: activity.payload })
    .from(activity)
    .where(and(eq(activity.signupId, signupId), eq(activity.eventType, 'draft.nudge_sent')));
}

async function refusedRows(db: Db, signupId: string): Promise<number> {
  const rows = await db
    .select({ id: activity.id })
    .from(activity)
    .where(and(eq(activity.signupId, signupId), eq(activity.eventType, 'draft.nudge_refused')));
  return rows.length;
}

async function dueIds(db: Db): Promise<string[]> {
  return (await selectDueDraftNudges(db)).map((r) => r.signupId);
}

describe('draft email (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardown(fx);
  });

  /**
   * The send job, run now, sends nothing, records nothing (beyond the
   * `rowsBefore` sends already recorded) and logs the rule the draft failed.
   */
  async function expectNoSend(signupId: string, reason: string, rowsBefore = 0) {
    const send = vi.spyOn(getEmailTransport(), 'send');
    const info = vi.spyOn(log, 'info');
    try {
      await sendDraftNudgeJob({ signupId });
      expect(send).not.toHaveBeenCalled();
      expect(info).toHaveBeenCalledWith(
        { signupId, reasons: [reason] },
        'draft email no longer due; skipping',
      );
    } finally {
      send.mockRestore();
      info.mockRestore();
    }
    expect(await sentRows(fx.db, signupId)).toHaveLength(rowsBefore);
  }

  it('emails a due draft to its organizer exactly once', async () => {
    const signupId = await makeDraft(fx, 'Snack duty — Spring season');
    expect(await dueIds(fx.db)).toContain(signupId);

    const send = vi.spyOn(getEmailTransport(), 'send');
    try {
      // A scan, its job, then the next scan's job for the same draft: the
      // queue does not dedupe, the draft.nudge_sent row does.
      await sendDraftNudgeJob({ signupId });
      await sendDraftNudgeJob({ signupId });
      expect(send).toHaveBeenCalledTimes(1);
      const message = send.mock.calls[0]?.[0];
      expect(message?.to).toBe(fx.email);
      expect(message?.subject).toBe('Ready to publish: Snack duty — Spring season');
      expect(message?.text).toContain('Finish and publish');
      expect(message?.text).toContain(`/app/signups/${signupId}/build`);
      expect(message?.html).toMatch(/<html[^>]* lang="en"/);
      expect(message?.text).toContain('Stop emails about your signups');
      expect(message?.text).toContain(`/login/organizer-emails?o=${fx.organizerId}&token=`);
      expect(message?.headers?.['List-Unsubscribe']).toContain(
        `/api/public/organizer-email-optout?o=${fx.organizerId}&token=`,
      );
      expect(message?.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    } finally {
      send.mockRestore();
    }

    expect(await sentRows(fx.db, signupId)).toEqual([
      { actorType: 'system', actorId: null, payload: { channel: 'email' } },
    ]);
    expect(await dueIds(fx.db)).not.toContain(signupId);
  });

  it('sends nothing for a published signup', async () => {
    const signupId = await makeDraft(fx, 'Published');
    const pub = await publishSignup(fx.db, fx.actor, signupId);
    if (!pub.ok) throw new Error(pub.error.message);
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, 'not a draft');
  });

  it('sends nothing for a deleted draft', async () => {
    const signupId = await makeDraft(fx, 'Deleted');
    const del = await deleteSignup(fx.db, fx.actor, signupId);
    if (!del.ok) throw new Error(del.error.message);
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, 'signup deleted');
  });

  it('sends nothing for a draft with nothing filled in', async () => {
    const signupId = await makeDraft(fx, 'Empty', { filled: false });
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, 'no slot filled in');
  });

  it('does not count a value under a ref no field has', async () => {
    const signupId = await makeDraft(fx, 'Stray value', { filled: false });
    await fx.db
      .update(slots)
      .set({ values: { gone: 'Left over from a deleted field', what: '' } })
      .where(eq(slots.signupId, signupId));
    expect(await dueIds(fx.db)).not.toContain(signupId);
  });

  it('counts a draft with only one field filled in', async () => {
    const signupId = await makeDraft(fx, 'Date only', { filled: false });
    await fx.db
      .update(slots)
      .set({ values: { date: '2030-04-06' } })
      .where(eq(slots.signupId, signupId));
    expect(await dueIds(fx.db)).toContain(signupId);
  });

  it('waits until a draft is a few hours old', async () => {
    const signupId = await makeDraft(fx, 'Too recent', { startedHoursAgo: 2.5 });
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, 'created too recently');
  });

  it('sends nothing for a draft started more than two days ago', async () => {
    const signupId = await makeDraft(fx, 'Too old', { startedHoursAgo: 49 });
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, 'created too long ago');
  });

  it('sends nothing for a draft a connected AI assistant created', async () => {
    const signupId = await makeDraft(fx, 'From an assistant', {
      templateId: 'mcp',
      viaClientId: 'https://assistant.example/client.json',
    });
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, 'made by an AI assistant');
  });

  it('sends nothing for a copy made with Run it again', async () => {
    const original = await makeDraft(fx, 'Snack duty — Spring season', { startedHoursAgo: 72 });
    const copied = await copySignup(fx.db, fx.actor, original, {
      title: 'Snack duty — Autumn season',
    });
    if (!copied.ok) throw new Error(`copySignup failed: ${copied.error.message}`);
    const signupId = copied.value.id;
    await fx.db
      .update(signups)
      .set({ createdAt: sql`now() - interval '4 hours'` })
      .where(eq(signups.id, signupId));
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, 'made as a copy');
  });

  it('counts a value of only spaces as empty', async () => {
    const signupId = await makeDraft(fx, 'Spaces', { filled: false });
    await fx.db
      .update(slots)
      .set({ values: { what: '   ' } })
      .where(eq(slots.signupId, signupId));
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, 'no slot filled in');
  });

  it('sends nothing once its organizer can no longer edit it', async () => {
    const signupId = await makeDraft(fx, 'Made a viewer');
    expect(await dueIds(fx.db)).toContain(signupId);
    await fx.db
      .update(workspaceMembers)
      .set({ role: 'viewer' })
      .where(eq(workspaceMembers.organizerId, fx.organizerId));
    try {
      expect(await dueIds(fx.db)).not.toContain(signupId);
      await expectNoSend(signupId, 'organizer can no longer edit it');
    } finally {
      await fx.db
        .update(workspaceMembers)
        .set({ role: 'owner' })
        .where(eq(workspaceMembers.organizerId, fx.organizerId));
    }
  });

  it('emails about a Magic Compose draft', async () => {
    const signupId = await makeDraft(fx, 'From Magic Compose', { templateId: 'magic-compose' });
    expect(await dueIds(fx.db)).toContain(signupId);
  });

  it('skips the send when the draft was published after being queued', async () => {
    const signupId = await makeDraft(fx, 'Published mid-flight');
    expect(await dueIds(fx.db)).toContain(signupId);
    await fx.db.update(signups).set({ status: 'open' }).where(eq(signups.id, signupId));
    await expectNoSend(signupId, 'not a draft');
  });

  it('skips the send when the draft was emptied after being queued', async () => {
    const signupId = await makeDraft(fx, 'Emptied mid-flight');
    expect(await dueIds(fx.db)).toContain(signupId);
    await fx.db.update(slots).set({ values: {} }).where(eq(slots.signupId, signupId));
    await expectNoSend(signupId, 'no slot filled in');
  });

  it('sends nothing once its organizer has been taken out of the workspace', async () => {
    const signupId = await makeDraft(fx, 'Removed member');
    await fx.db
      .update(workspaceMembers)
      .set({ status: 'removed' })
      .where(eq(workspaceMembers.organizerId, fx.organizerId));
    try {
      expect(await dueIds(fx.db)).not.toContain(signupId);
      await expectNoSend(signupId, 'organizer can no longer edit it');
    } finally {
      await fx.db
        .update(workspaceMembers)
        .set({ status: 'active' })
        .where(eq(workspaceMembers.organizerId, fx.organizerId));
    }
  });

  it("writes the email in the language stored on the organizer's account", async () => {
    ship('organizer', ['en', OTHER_LOCALE]);
    await fx.db
      .update(organizers)
      .set({ locale: OTHER_LOCALE })
      .where(eq(organizers.id, fx.organizerId));
    const signupId = await makeDraft(fx, 'In their language');
    const send = vi.spyOn(getEmailTransport(), 'send');
    try {
      await sendDraftNudgeJob({ signupId });
      const message = send.mock.calls[0]?.[0];
      expect(message?.html).toMatch(new RegExp(`<html[^>]* lang="${OTHER_LOCALE}"`));
      expect(message?.subject).toBe(
        getTranslator(OTHER_LOCALE, 'organizer.draftEmail', {
          onError: (error) => {
            throw error;
          },
        })('subject', { title: 'In their language' }),
      );
    } finally {
      send.mockRestore();
      await fx.db.update(organizers).set({ locale: null }).where(eq(organizers.id, fx.organizerId));
    }
  });

  describe('when the mail server refuses the address', () => {
    /** A nodemailer-style refusal at RCPT TO, with the server's whole reply. */
    const refusal = (response: string) =>
      Object.assign(new Error(`Can't send mail - all recipients were rejected: ${response}`), {
        code: 'EENVELOPE',
        response,
        responseCode: Number(response.slice(0, 3)),
        command: 'RCPT TO',
      });

    it('records a permanent refusal and stops trying', async () => {
      const signupId = await makeDraft(fx, 'Refused for good');
      const send = vi
        .spyOn(getEmailTransport(), 'send')
        .mockRejectedValue(refusal('550 5.1.1 <pat@example.com>: Recipient address rejected'));
      try {
        await expect(sendDraftNudgeJob({ signupId })).resolves.toBeUndefined();
        expect(await dueIds(fx.db)).not.toContain(signupId);
        await sendDraftNudgeJob({ signupId });
        expect(send).toHaveBeenCalledTimes(1);
      } finally {
        send.mockRestore();
      }
      expect(await sentRows(fx.db, signupId)).toEqual([]);
      expect(await refusedRows(fx.db, signupId)).toBe(1);
    });

    it('rethrows a temporary refusal, so the job retries and the draft stays due', async () => {
      const signupId = await makeDraft(fx, 'Refused for now');
      const send = vi
        .spyOn(getEmailTransport(), 'send')
        .mockRejectedValue(refusal('421 4.7.0 Try again later'));
      try {
        await expect(sendDraftNudgeJob({ signupId })).rejects.toThrow();
      } finally {
        send.mockRestore();
      }
      expect(await refusedRows(fx.db, signupId)).toBe(0);
      expect(await dueIds(fx.db)).toContain(signupId);
    });
  });

  it('warns when the signup does not exist', async () => {
    const warn = vi.spyOn(log, 'warn');
    try {
      await sendDraftNudgeJob({ signupId: makeId('sig') });
      expect(warn).toHaveBeenCalledWith(
        { signupId: expect.any(String) },
        'signup not found for draft email',
      );
    } finally {
      warn.mockRestore();
    }
  });
});

describe('draft email for an organizer who turned it off (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardown(fx);
  });

  it('sends nothing once the organizer turned these emails off', async () => {
    const signupId = await makeDraft(fx, 'Opted out');
    expect(await dueIds(fx.db)).toContain(signupId);
    await fx.db
      .update(organizers)
      .set({ organizerEmailsOptedOutAt: new Date() })
      .where(eq(organizers.id, fx.organizerId));
    expect(await dueIds(fx.db)).not.toContain(signupId);

    const send = vi.spyOn(getEmailTransport(), 'send');
    const info = vi.spyOn(log, 'info');
    try {
      await sendDraftNudgeJob({ signupId });
      expect(send).not.toHaveBeenCalled();
      expect(info).toHaveBeenCalledWith(
        { signupId, reasons: ['organizer opted out'] },
        'draft email no longer due; skipping',
      );
    } finally {
      send.mockRestore();
      info.mockRestore();
    }
  });
});

describe('draft email while the instance turns it off (db)', () => {
  let fx: Fixture;

  /** ORGANIZER_EMAILS as the worker would read it at its next start. */
  function organizerEmails(value: string | undefined): void {
    if (value === undefined) delete process.env.ORGANIZER_EMAILS;
    else process.env.ORGANIZER_EMAILS = value;
    resetEnvCache();
  }

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterEach(() => {
    organizerEmails(undefined);
    queue.send.mockClear();
  });

  afterAll(async () => {
    await teardown(fx);
  });

  it.each([
    ['unset', undefined],
    ['draft', 'draft'],
    ['draft,ended', 'draft,ended'],
  ])('queues a due draft while ORGANIZER_EMAILS is %s', async (_, value) => {
    organizerEmails(value);
    const signupId = await makeDraft(fx, 'Turned on');
    const { enqueued } = await dispatchDraftNudges();
    expect(queue.send).toHaveBeenCalledWith(
      QUEUES.draftNudgeSend,
      { signupId },
      { singletonKey: signupId },
    );
    expect(enqueued).toBe(queue.send.mock.calls.length);
  });

  it.each(['unseen', 'ended', 'unseen,ended', 'none'])(
    'scans and queues nothing while ORGANIZER_EMAILS is %s',
    async (value) => {
      organizerEmails(value);
      const signupId = await makeDraft(fx, 'Turned off');
      // Due by its own rules: only the setting holds it back.
      expect(await dueIds(fx.db)).toContain(signupId);
      await expect(dispatchDraftNudges()).resolves.toEqual({ enqueued: 0 });
      expect(queue.send).not.toHaveBeenCalled();
    },
  );

  it.each(['unseen', 'ended', 'unseen,ended', 'none'])(
    'sends nothing for a job queued before the worker restarted with ORGANIZER_EMAILS %s',
    async (value) => {
      const signupId = await makeDraft(fx, 'Queued before the restart');
      organizerEmails(value);
      const send = vi.spyOn(getEmailTransport(), 'send');
      const info = vi.spyOn(log, 'info');
      try {
        await sendDraftNudgeJob({ signupId });
        expect(send).not.toHaveBeenCalled();
        expect(info).toHaveBeenCalledWith(
          { signupId },
          'draft emails are off (ORGANIZER_EMAILS); skipping',
        );
      } finally {
        send.mockRestore();
        info.mockRestore();
      }
      expect(await sentRows(fx.db, signupId)).toEqual([]);
      expect(await refusedRows(fx.db, signupId)).toBe(0);
      // Nothing was recorded, so turned on again it is still due.
      organizerEmails(undefined);
      expect(await dueIds(fx.db)).toContain(signupId);
    },
  );
});
