import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { commitments } from '@/db/schema/commitments';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { signups } from '@/db/schema/signups';
import { slots } from '@/db/schema/slots';
import { workspaces } from '@/db/schema/workspaces';
import { getEmailTransport } from '@/email';
import type { CatalogLocale } from '@/i18n/config';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { ship } from '@/i18n/testing/ship';
import { getTranslator } from '@/i18n/translator';
import { recordActivity } from '@/lib/activity';
import { resetEnvCache } from '@/lib/env';
import { makeId } from '@/lib/ids';
import { buildPageUrl, printSheetUrl, publicSignupUrl } from '@/lib/links';
import { log } from '@/lib/log';
import type { Actor } from '@/lib/policy';
import { shareMessage } from '@/lib/share-message';
import { recordPublicView } from '@/lib/view-tracker';
import { commitToSlot, committedBySlot } from '@/services/commitments';
import {
  archiveSignup,
  closeSignup,
  createSignup,
  deleteSignup,
  getSignupForOrganizer,
  publishSignup,
  reopenSignup,
} from '@/services/signups';
import { deleteSlot, listSlotsForSignup } from '@/services/slots';
import { QUEUES } from './queue-names';
import { dispatchUnseenEmails, selectDueUnseenEmails, sendUnseenEmailJob } from './unseen-emails';

// pg-boss, as the dispatch scan sees it: a stand-in that records each job it
// is sent, so a test can see what a scan queues with no worker running.
const queue = vi.hoisted(() => ({ send: vi.fn(async (..._job: unknown[]) => 'job-id') }));
vi.mock('./queue', () => ({ getBoss: async () => ({ send: queue.send }) }));

// Every test here but the switch's own expects the unseen email on, as it is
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
  const slug = `unseen-${workspaceId.slice(-8).toLowerCase()}`;
  const email = `${slug}@example.test`;

  await db.transaction(async (tx) => {
    await tx.insert(organizers).values({ id: organizerId, email, name: 'Unseen Email Org' });
    await tx.insert(workspaces).values({
      id: workspaceId,
      slug,
      name: 'Unseen Email Workspace',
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
  // Workspace first: it cascades the signups, their slots, sign-ups and
  // activity, which is what still references the organizer.
  await fx.db.delete(workspaces).where(eq(workspaces.id, fx.workspaceId));
  await fx.db.delete(activity).where(eq(activity.actorId, fx.organizerId));
  await fx.db.delete(organizers).where(eq(organizers.id, fx.organizerId));
}

interface SignupOptions {
  /** Hours since it first opened. Defaults to 49: due. */
  publishedHoursAgo?: number;
  /** Hours ahead of now of each slot, in order, null for none. Defaults to one slot three days ahead. */
  slotsHoursAhead?: (number | null)[];
  /** Settings to store, such as a lockout or a language. */
  settings?: Record<string, unknown>;
}

/** The manual form's Date field: what dates a slot (`slot_at`). */
const DATE_FIELD = {
  ref: 'date',
  label: 'Date',
  fieldType: 'date' as const,
  sortOrder: 0,
  config: { fieldType: 'date' as const },
};

/**
 * A published signup with dated slots, nobody signed up and no visits, then
 * moved back in time by rewriting when it first opened and each slot's
 * `slot_at`, so each test places itself relative to the 48- and 72-hour
 * bounds.
 */
async function makeSignup(fx: Fixture, title: string, opts: SignupOptions = {}): Promise<string> {
  const ahead = opts.slotsHoursAhead ?? [72];
  const created = await createSignup(
    fx.db,
    fx.actor,
    fx.workspaceId,
    {
      title,
      description: '',
      tags: [],
      visibility: 'unlisted',
      settings: opts.settings ?? {},
    },
    {
      template: {
        id: 'default',
        fields: [DATE_FIELD],
        slots: ahead.map(() => ({ capacity: 5, values: { date: '2030-04-06' } })),
      },
    },
  );
  if (!created.ok) throw new Error(`createSignup failed: ${created.error.message}`);
  const signupId = created.value.id;
  const pub = await publishSignup(fx.db, fx.actor, signupId);
  if (!pub.ok) throw new Error(`publishSignup failed: ${pub.error.message}`);
  const hoursAgo = opts.publishedHoursAgo ?? 49;
  await fx.db
    .update(signups)
    .set({ opensAt: sql`now() - make_interval(mins => ${Math.round(hoursAgo * 60)})` })
    .where(eq(signups.id, signupId));
  const made = await listSlotsForSignup(fx.db, signupId);
  for (const [i, slot] of made.entries()) {
    const hours = ahead[i];
    await fx.db
      .update(slots)
      .set({
        slotAt:
          hours === null || hours === undefined
            ? null
            : sql`now() + make_interval(mins => ${Math.round(hours * 60)})`,
      })
      .where(eq(slots.id, slot.id));
  }
  return signupId;
}

const BROWSER = {
  userAgent:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  referer: null,
  dnt: false,
};

/** A visit to the signup's public page, recorded as the page records it. */
async function visit(fx: Fixture, signupId: string, isOrganizer: boolean) {
  await recordPublicView({
    signupId,
    workspaceId: fx.workspaceId,
    signupStatus: 'open',
    isReturning: false,
    isOrganizer,
    signals: BROWSER,
  });
}

/** Signs Pat up for the signup's first slot. */
async function signUp(fx: Fixture, signupId: string): Promise<string> {
  const [slot] = await listSlotsForSignup(fx.db, signupId);
  const commit = await commitToSlot(fx.db, slot!.id, {
    name: 'Pat Example',
    email: 'pat@example.com',
    quantity: 1,
  });
  if (!commit.ok) throw new Error(`commitToSlot failed: ${commit.error.message}`);
  return commit.value.commitment.id;
}

async function sentRows(db: Db, signupId: string) {
  return db
    .select({ actorType: activity.actorType, actorId: activity.actorId, payload: activity.payload })
    .from(activity)
    .where(
      and(eq(activity.signupId, signupId), eq(activity.eventType, 'signup.unseen_email_sent')),
    );
}

async function refusedRows(db: Db, signupId: string): Promise<number> {
  const rows = await db
    .select({ id: activity.id })
    .from(activity)
    .where(
      and(eq(activity.signupId, signupId), eq(activity.eventType, 'signup.unseen_email_refused')),
    );
  return rows.length;
}

async function dueIds(db: Db): Promise<string[]> {
  return (await selectDueUnseenEmails(db)).map((r) => r.signupId);
}

/**
 * The message the share panel offers for the signup, built as the signup's
 * layout builds it: from the organizer's read of the signup and its spots
 * taken, in the signup's language.
 */
async function sharePanelMessage(fx: Fixture, signupId: string, locale: CatalogLocale) {
  const read = await getSignupForOrganizer(fx.db, fx.actor, signupId);
  if (!read.ok) throw new Error(read.error.message);
  const t = getTranslator(locale, 'participant.share', {
    onError: (error) => {
      throw error;
    },
  });
  return shareMessage(
    read.value,
    publicSignupUrl(read.value.slug),
    { locale, t },
    await committedBySlot(fx.db, signupId),
  );
}

/** The plain text with each run of whitespace made one space, as a reader sees it. */
const squash = (text: string | undefined) => (text ?? '').replace(/\s+/g, ' ');

describe('email about a signup nobody has signed up for (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardown(fx);
  });

  /**
   * The send job, run now, sends nothing, records nothing and logs the rules
   * the signup failed.
   */
  async function expectNoSend(signupId: string, reasons: string[]) {
    const send = vi.spyOn(getEmailTransport(), 'send');
    const info = vi.spyOn(log, 'info');
    try {
      await sendUnseenEmailJob({ signupId });
      expect(send).not.toHaveBeenCalled();
      expect(info).toHaveBeenCalledWith(
        { signupId, reasons },
        'unseen email no longer due; skipping',
      );
    } finally {
      send.mockRestore();
      info.mockRestore();
    }
    expect(await sentRows(fx.db, signupId)).toHaveLength(0);
  }

  it('emails the owner once, two days after publishing, with its link, message and sheet', async () => {
    const signupId = await makeSignup(fx, 'Snack duty — Spring season', {
      slotsHoursAhead: [72, null],
    });
    expect(await dueIds(fx.db)).toContain(signupId);
    const [row] = await fx.db
      .select({ slug: signups.slug, opensAt: signups.opensAt })
      .from(signups)
      .where(eq(signups.id, signupId));
    const message = await sharePanelMessage(fx, signupId, 'en');

    const send = vi.spyOn(getEmailTransport(), 'send');
    try {
      // A scan, its job, then the next scan's job for the same signup: the
      // queue does not dedupe, the signup.unseen_email_sent row does.
      await sendUnseenEmailJob({ signupId });
      await sendUnseenEmailJob({ signupId });
      expect(send).toHaveBeenCalledTimes(1);
      const sent = send.mock.calls[0]?.[0];
      expect(sent?.to).toBe(fx.email);
      expect(sent?.subject).toBe('Nobody has signed up for Snack duty — Spring season yet');
      expect(sent?.html).toMatch(/<html[^>]* lang="en"/);
      // The share panel's message, line for line, in a block marked with the
      // signup's language.
      expect(message.split('\n')).toHaveLength(3);
      expect(squash(sent?.text)).toContain(squash(message));
      expect(sent?.html).toContain(message.split('\n').join('<br/>'));
      expect(sent?.html).toMatch(/<p[^>]* lang="en"[^>]*>Snack duty — Spring season<br\/>/);
      // The public page, the sheet to print and the Build tab.
      const publicUrl = publicSignupUrl(row!.slug);
      expect(sent?.html).toContain(`href="${publicUrl}"`);
      expect(sent?.html).toContain(`href="${printSheetUrl(row!.slug)}"`);
      expect(printSheetUrl(row!.slug)).toBe(`${publicUrl}/print`);
      expect(sent?.html).toContain(`href="${buildPageUrl(signupId)}"`);
      expect(buildPageUrl(signupId)).toMatch(new RegExp(`/app/signups/${signupId}/build$`));
      expect(squash(sent?.text)).toContain('Open your signup');
      expect(squash(sent?.text)).toContain(
        'Nobody has signed up for Snack duty — Spring season yet.',
      );
      expect(sent?.text).toContain('Stop emails about your signups');
      expect(sent?.text).toContain(`/login/organizer-emails?o=${fx.organizerId}&token=`);
      expect(sent?.headers?.['List-Unsubscribe']).toContain(
        `/api/public/organizer-email-optout?o=${fx.organizerId}&token=`,
      );
      expect(sent?.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
      // It never claims nobody opened it: a visit can go uncounted.
      for (const part of [sent?.subject, sent?.text, sent?.html]) {
        expect(part).not.toMatch(/opened|seen|visited/i);
      }
    } finally {
      send.mockRestore();
    }

    const rows = await sentRows(fx.db, signupId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorType: 'system',
      actorId: null,
      payload: { organizerId: fx.organizerId },
    });
    expect(Date.parse((rows[0]!.payload as { publishedAt: string }).publishedAt)).toBe(
      row!.opensAt!.getTime(),
    );
    expect(await dueIds(fx.db)).not.toContain(signupId);
  });

  it('still emails when only its own organizers have visited', async () => {
    const signupId = await makeSignup(fx, 'Only the organizer looked');
    await visit(fx, signupId, true);
    await visit(fx, signupId, true);
    expect(await dueIds(fx.db)).toContain(signupId);
  });

  it('sends nothing once anyone else has visited', async () => {
    const signupId = await makeSignup(fx, 'Someone looked');
    await visit(fx, signupId, true);
    await visit(fx, signupId, false);
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['someone visited']);
  });

  // Visit rows from before visits said whose they were.
  it('counts a visit row that doesn’t say whose it was as a visit', async () => {
    const signupId = await makeSignup(fx, 'Looked before the upgrade');
    await recordActivity(fx.db, {
      signupId,
      workspaceId: fx.workspaceId,
      actor: { actorId: null, actorType: 'system' },
      eventType: 'signup.viewed',
      payload: { uaClass: 'browser', refererHost: null, isReturning: false, signupStatus: 'open' },
    });
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['someone visited']);
  });

  // The Build tab's own view is an organizer row, not a visit.
  it('doesn’t count the organizer opening the Build tab as a visit', async () => {
    const signupId = await makeSignup(fx, 'Built and looked at');
    await recordActivity(fx.db, {
      signupId,
      workspaceId: fx.workspaceId,
      actor: { actorId: fx.organizerId, actorType: 'organizer' },
      eventType: 'signup.viewed',
      payload: { device: 'computer' },
    });
    expect(await dueIds(fx.db)).toContain(signupId);
  });

  it('sends nothing for a draft', async () => {
    const signupId = await makeSignup(fx, 'Back to a draft');
    await fx.db.update(signups).set({ status: 'draft' }).where(eq(signups.id, signupId));
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['signup not open']);
  });

  it('sends nothing for a closed signup', async () => {
    const signupId = await makeSignup(fx, 'Closed');
    const closed = await closeSignup(fx.db, fx.actor, signupId);
    if (!closed.ok) throw new Error(closed.error.message);
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['signup not open']);
  });

  it('sends nothing for an archived signup', async () => {
    const signupId = await makeSignup(fx, 'Archived');
    const archived = await archiveSignup(fx.db, fx.actor, signupId);
    if (!archived.ok) throw new Error(archived.error.message);
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['signup not open']);
  });

  it('sends nothing for a deleted signup', async () => {
    const signupId = await makeSignup(fx, 'Deleted');
    const del = await deleteSignup(fx.db, fx.actor, signupId);
    if (!del.ok) throw new Error(del.error.message);
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['signup deleted']);
  });

  it('sends nothing once its closing time has passed', async () => {
    const signupId = await makeSignup(fx, 'Closing time passed');
    await fx.db
      .update(signups)
      .set({ closesAt: sql`now() - interval '1 hour'` })
      .where(eq(signups.id, signupId));
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['past its closing time']);
  });

  it('still emails while its closing time is ahead', async () => {
    const signupId = await makeSignup(fx, 'Closing time ahead');
    await fx.db
      .update(signups)
      .set({ closesAt: sql`now() + interval '1 day'` })
      .where(eq(signups.id, signupId));
    expect(await dueIds(fx.db)).toContain(signupId);
  });

  it('waits until two days after it was published', async () => {
    const signupId = await makeSignup(fx, 'Too recent', { publishedHoursAgo: 47 });
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['published too recently']);
  });

  it('waits two days after a reopen, as after publishing', async () => {
    // Published 60 hours ago, closed soon after and reopened just now: it
    // has been open to visitors for minutes, not two days.
    const signupId = await makeSignup(fx, 'Closed, then reopened', { publishedHoursAgo: 60 });
    const closed = await closeSignup(fx.db, fx.actor, signupId);
    if (!closed.ok) throw new Error(closed.error.message);
    const reopened = await reopenSignup(fx.db, fx.actor, signupId);
    if (!reopened.ok) throw new Error(reopened.error.message);
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['reopened too recently']);

    // Once the reopen is two days back, the email is due again.
    await fx.db
      .update(activity)
      .set({ occurredAt: sql`now() - interval '49 hours'` })
      .where(and(eq(activity.signupId, signupId), eq(activity.eventType, 'signup.reopened')));
    expect(await dueIds(fx.db)).toContain(signupId);
  });

  it('sends nothing once it was published more than three days ago', async () => {
    const signupId = await makeSignup(fx, 'Too old', { publishedHoursAgo: 73 });
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['published too long ago']);
  });

  it('sends nothing once someone has signed up', async () => {
    const signupId = await makeSignup(fx, 'Signed up for');
    await signUp(fx, signupId);
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['someone signed up']);
  });

  it('sends nothing when the one sign-up was cancelled', async () => {
    const signupId = await makeSignup(fx, 'Signed up, then cancelled');
    const commitmentId = await signUp(fx, signupId);
    await fx.db
      .update(commitments)
      .set({ status: 'cancelled' })
      .where(eq(commitments.id, commitmentId));
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['someone signed up']);
  });

  it('sends nothing when the slot someone signed up for was deleted since', async () => {
    const signupId = await makeSignup(fx, 'Slot deleted', { slotsHoursAhead: [72, 96] });
    await signUp(fx, signupId);
    const [first] = await listSlotsForSignup(fx.db, signupId);
    const del = await deleteSlot(fx.db, fx.actor, first!.id, { force: true });
    if (!del.ok) throw new Error(del.error.message);
    expect(
      await fx.db.select().from(commitments).where(eq(commitments.signupId, signupId)),
    ).toEqual([]);
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['someone signed up']);
  });

  it('sends nothing when every slot is past', async () => {
    const signupId = await makeSignup(fx, 'All past', { slotsHoursAhead: [-2, -30] });
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['no slot left to take']);
  });

  it('sends nothing when every slot is closed', async () => {
    const signupId = await makeSignup(fx, 'All closed', { slotsHoursAhead: [72, null] });
    await fx.db.update(slots).set({ status: 'closed' }).where(eq(slots.signupId, signupId));
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['no slot left to take']);
  });

  it('sends nothing when every slot still ahead is inside its lockout', async () => {
    const signupId = await makeSignup(fx, 'All locked out', {
      slotsHoursAhead: [10, 20, -5],
      settings: { lockoutHoursBeforeSlot: 24 },
    });
    expect(await dueIds(fx.db)).not.toContain(signupId);
    await expectNoSend(signupId, ['no slot left to take']);
  });

  it('emails when one slot is still outside its lockout', async () => {
    const signupId = await makeSignup(fx, 'One slot left', {
      slotsHoursAhead: [10, 30],
      settings: { lockoutHoursBeforeSlot: 24 },
    });
    expect(await dueIds(fx.db)).toContain(signupId);
  });

  it('sends nothing once its owner is a viewer of its workspace', async () => {
    const signupId = await makeSignup(fx, 'Made a viewer');
    expect(await dueIds(fx.db)).toContain(signupId);
    await fx.db
      .update(workspaceMembers)
      .set({ role: 'viewer' })
      .where(eq(workspaceMembers.organizerId, fx.organizerId));
    try {
      expect(await dueIds(fx.db)).not.toContain(signupId);
      await expectNoSend(signupId, ['organizer can no longer edit it']);
    } finally {
      await fx.db
        .update(workspaceMembers)
        .set({ role: 'owner' })
        .where(eq(workspaceMembers.organizerId, fx.organizerId));
    }
  });

  it("writes the email in the owner's stored language, and the title and message in the signup's", async () => {
    ship('organizer', ['en', OTHER_LOCALE]);
    ship('participant', ['en', OTHER_LOCALE]);
    await fx.db
      .update(organizers)
      .set({ locale: OTHER_LOCALE })
      .where(eq(organizers.id, fx.organizerId));
    const signupId = await makeSignup(fx, 'In their language');
    const message = await sharePanelMessage(fx, signupId, 'en');
    const send = vi.spyOn(getEmailTransport(), 'send');
    try {
      await sendUnseenEmailJob({ signupId });
      const sent = send.mock.calls[0]?.[0];
      expect(sent?.html).toMatch(new RegExp(`<html[^>]* lang="${OTHER_LOCALE}"`));
      // The signup itself is still in English, so its title and message are marked so.
      expect(sent?.html).toContain('<strong lang="en">In their language</strong>');
      expect(sent?.html).toMatch(/<p[^>]* lang="en"[^>]*>In their language<br\/>/);
      expect(squash(sent?.text)).toContain(squash(message));
      expect(sent?.subject).toBe(
        getTranslator(OTHER_LOCALE, 'organizer.unseenEmail', {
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

  it("writes the message in the signup's language for an organizer in English", async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    const signupId = await makeSignup(fx, 'Their signup', { settings: { locale: OTHER_LOCALE } });
    const message = await sharePanelMessage(fx, signupId, OTHER_LOCALE);
    expect(message).not.toBe(await sharePanelMessage(fx, signupId, 'en'));
    const send = vi.spyOn(getEmailTransport(), 'send');
    try {
      await sendUnseenEmailJob({ signupId });
      const sent = send.mock.calls[0]?.[0];
      expect(sent?.html).toMatch(/<html[^>]* lang="en"/);
      expect(sent?.html).toContain(`<strong lang="${OTHER_LOCALE}">Their signup</strong>`);
      expect(squash(sent?.text)).toContain(squash(message));
    } finally {
      send.mockRestore();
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
      const signupId = await makeSignup(fx, 'Refused for good');
      const send = vi
        .spyOn(getEmailTransport(), 'send')
        .mockRejectedValue(refusal('550 5.1.1 <pat@example.com>: Recipient address rejected'));
      try {
        await expect(sendUnseenEmailJob({ signupId })).resolves.toBeUndefined();
        expect(await dueIds(fx.db)).not.toContain(signupId);
        await sendUnseenEmailJob({ signupId });
        expect(send).toHaveBeenCalledTimes(1);
      } finally {
        send.mockRestore();
      }
      expect(await sentRows(fx.db, signupId)).toEqual([]);
      expect(await refusedRows(fx.db, signupId)).toBe(1);
    });

    it('rethrows a temporary refusal, so the job retries and the signup stays due', async () => {
      const signupId = await makeSignup(fx, 'Refused for now');
      const send = vi
        .spyOn(getEmailTransport(), 'send')
        .mockRejectedValue(refusal('421 4.7.0 Try again later'));
      try {
        await expect(sendUnseenEmailJob({ signupId })).rejects.toThrow();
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
      await sendUnseenEmailJob({ signupId: makeId('sig') });
      expect(warn).toHaveBeenCalledWith(
        { signupId: expect.any(String) },
        'signup not found for unseen email',
      );
    } finally {
      warn.mockRestore();
    }
  });
});

describe('email about a signup nobody has signed up for, once organizer emails are off (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardown(fx);
  });

  it('sends nothing once the organizer turned organizer emails off', async () => {
    const signupId = await makeSignup(fx, 'Opted out');
    expect(await dueIds(fx.db)).toContain(signupId);
    await fx.db
      .update(organizers)
      .set({ organizerEmailsOptedOutAt: new Date() })
      .where(eq(organizers.id, fx.organizerId));
    expect(await dueIds(fx.db)).not.toContain(signupId);

    const send = vi.spyOn(getEmailTransport(), 'send');
    const info = vi.spyOn(log, 'info');
    try {
      await sendUnseenEmailJob({ signupId });
      expect(send).not.toHaveBeenCalled();
      expect(info).toHaveBeenCalledWith(
        { signupId, reasons: ['organizer opted out'] },
        'unseen email no longer due; skipping',
      );
    } finally {
      send.mockRestore();
      info.mockRestore();
    }
    const rows = await fx.db
      .select({ id: activity.id })
      .from(activity)
      .where(
        and(
          eq(activity.signupId, signupId),
          inArray(activity.eventType, ['signup.unseen_email_sent', 'signup.unseen_email_refused']),
        ),
      );
    expect(rows).toEqual([]);
  });
});

describe('unseen email while the instance turns it off (db)', () => {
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
    ['unseen', 'unseen'],
    ['draft,unseen', 'draft,unseen'],
  ])('queues a due signup while ORGANIZER_EMAILS is %s', async (_, value) => {
    organizerEmails(value);
    const signupId = await makeSignup(fx, 'Turned on');
    const { enqueued } = await dispatchUnseenEmails();
    expect(queue.send).toHaveBeenCalledWith(
      QUEUES.unseenEmailSend,
      { signupId },
      { singletonKey: signupId },
    );
    expect(enqueued).toBe(queue.send.mock.calls.length);
  });

  it.each(['draft', 'ended', 'none'])(
    'scans and queues nothing while ORGANIZER_EMAILS is %s',
    async (value) => {
      organizerEmails(value);
      const signupId = await makeSignup(fx, 'Turned off');
      // Due by its own rules: only the setting holds it back.
      expect(await dueIds(fx.db)).toContain(signupId);
      await expect(dispatchUnseenEmails()).resolves.toEqual({ enqueued: 0 });
      expect(queue.send).not.toHaveBeenCalled();
    },
  );

  it.each(['draft', 'ended', 'none'])(
    'sends nothing for a job queued before the worker restarted with ORGANIZER_EMAILS %s',
    async (value) => {
      const signupId = await makeSignup(fx, 'Queued before the restart');
      organizerEmails(value);
      const send = vi.spyOn(getEmailTransport(), 'send');
      const info = vi.spyOn(log, 'info');
      try {
        await sendUnseenEmailJob({ signupId });
        expect(send).not.toHaveBeenCalled();
        expect(info).toHaveBeenCalledWith(
          { signupId },
          'unseen emails are off (ORGANIZER_EMAILS); skipping',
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
