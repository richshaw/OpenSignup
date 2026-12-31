import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { and, eq, sql } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { signups } from '@/db/schema/signups';
import { workspaces } from '@/db/schema/workspaces';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { ship, shipOnlyEnglish } from '@/i18n/testing/ship';
import { makeId } from '@/lib/ids';
import { log, logOptions } from '@/lib/log';
import type { Actor } from '@/lib/policy';
import { cancelOwnCommitment, commitToSlot } from '@/services/commitments';
import { confirmHeldCommitment } from '@/services/held-commitments';
import {
  archiveSignup,
  closeSignup,
  createSignup,
  deleteSignup,
  publishSignup,
} from '@/services/signups';
import { addSlot } from '@/services/slots';
import { commitments } from '@/db/schema/commitments';
import { participants } from '@/db/schema/participants';
import { slots } from '@/db/schema/slots';
import { willSendReminder } from '@/lib/reminder-eligibility';
import type { SignupTemplate } from '@/lib/signup-templates';
import { selectDueReminders } from '@/jobs/reminders';
import { removeParticipantEmail } from '@/services/testing/participants';
import { getEmailTransport } from './index';
import { notifyCommitmentCreated } from './notify';

interface Fixture {
  db: Db;
  workspaceId: string;
  organizerId: string;
  actor: Actor;
}

async function setupWorkspace(): Promise<Fixture> {
  const db = getDb();
  const organizerId = makeId('org');
  const workspaceId = makeId('ws');
  const slug = `conf-${workspaceId.slice(-8).toLowerCase()}`;
  const email = `${slug}@example.test`;

  await db.transaction(async (tx) => {
    await tx.insert(organizers).values({ id: organizerId, email, name: 'Confirm Org' });
    await tx.insert(workspaces).values({
      id: workspaceId,
      slug,
      name: 'Confirm Workspace',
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
    actor: {
      kind: 'organizer',
      id: organizerId,
      email,
      workspaceIds: [workspaceId],
      workspaceRoles: { [workspaceId]: 'owner' },
    },
  };
}

/**
 * Commits once to a new published signup's one slot. `settings` and
 * `template` go to `createSignup`, `values` are the slot's.
 */
async function commitOnce(
  fx: Fixture,
  title: string,
  opts: {
    settings?: Record<string, unknown>;
    template?: SignupTemplate;
    values?: Record<string, unknown>;
  } = {},
) {
  const created = await createSignup(
    fx.db,
    fx.actor,
    fx.workspaceId,
    {
      title,
      description: '',
      tags: [],
      visibility: 'unlisted' as const,
      settings: opts.settings ?? {},
    },
    opts.template ? { template: opts.template } : {},
  );
  if (!created.ok) throw new Error(created.error.message);
  const slot = await addSlot(fx.db, fx.actor, created.value.id, {
    values: opts.values ?? {},
    capacity: 4,
  });
  if (!slot.ok) throw new Error(slot.error.message);
  const pub = await publishSignup(fx.db, fx.actor, created.value.id);
  if (!pub.ok) throw new Error(pub.error.message);
  const commit = await commitToSlot(fx.db, slot.value.id, {
    name: 'Dana Participant',
    email: `${slot.value.id.slice(-10).toLowerCase()}@example.test`,
    quantity: 1,
  });
  if (!commit.ok) throw new Error(commit.error.message);
  return {
    signupId: created.value.id,
    commitmentId: commit.value.commitment.id,
    participantId: commit.value.commitment.participantId,
    editToken: commit.value.editToken,
  };
}

async function confirmationRows(db: Db, commitmentId: string): Promise<number> {
  const rows = await db
    .select({ id: activity.id })
    .from(activity)
    .where(
      and(
        eq(activity.eventType, 'commitment.confirmation_sent'),
        sql`(${activity.payload}->>'commitmentId') = ${commitmentId}`,
      ),
    );
  return rows.length;
}

/** Sets when a sign-up was made and when its slot is. */
async function setTimes(db: Db, commitmentId: string, createdAt: Date, slotAt: Date) {
  const [signUp] = await db
    .update(commitments)
    .set({ createdAt })
    .where(eq(commitments.id, commitmentId))
    .returning({ slotId: commitments.slotId });
  if (!signUp) throw new Error('commitment not found');
  await db.update(slots).set({ slotAt }).where(eq(slots.id, signUp.slotId));
}

async function stopReminders(db: Db, participantId: string): Promise<void> {
  await db
    .update(participants)
    .set({ remindersOptedOutAt: new Date() })
    .where(eq(participants.id, participantId));
}

/**
 * Signs someone up `slotInHours` before their slot, and returns the
 * confirmation they are sent: its HTML, then its text. Unless told otherwise
 * the slot is three days away, far enough ahead for a reminder to be promised.
 */
async function receiptBody(
  fx: Fixture,
  title: string,
  optedOut: boolean,
  slotInHours = 72,
): Promise<string> {
  const { commitmentId, participantId, editToken } = await commitOnce(fx, title);
  if (optedOut) await stopReminders(fx.db, participantId);
  const now = Date.now();
  await setTimes(fx.db, commitmentId, new Date(now), new Date(now + slotInHours * 3_600_000));

  const send = vi.spyOn(getEmailTransport(), 'send');
  try {
    await notifyCommitmentCreated(fx.db, commitmentId, editToken);
    expect(send).toHaveBeenCalledTimes(1);
    const { html, text } = send.mock.calls[0]![0];
    return `${html}\n${text}`;
  } finally {
    send.mockRestore();
  }
}

describe('notifyCommitmentCreated (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await fx.db.delete(workspaces).where(eq(workspaces.id, fx.workspaceId));
    await fx.db.delete(organizers).where(eq(organizers.id, fx.organizerId));
  });

  it('records a confirmation_sent activity row', async () => {
    const { commitmentId, editToken } = await commitOnce(fx, 'Confirm me');
    await notifyCommitmentCreated(fx.db, commitmentId, editToken);
    expect(await confirmationRows(fx.db, commitmentId)).toBe(1);
  });

  it('does not send twice for the same commitment', async () => {
    const { commitmentId, editToken } = await commitOnce(fx, 'Confirm once');
    await notifyCommitmentCreated(fx.db, commitmentId, editToken);
    await notifyCommitmentCreated(fx.db, commitmentId, editToken);
    expect(await confirmationRows(fx.db, commitmentId)).toBe(1);
  });

  // A delete landing between the commit and the email: `commitToSlot` reads
  // the signup without a lock, so it can.
  it('sends nothing once the signup is deleted', async () => {
    const { signupId, commitmentId, editToken } = await commitOnce(fx, 'Deleted before email');
    const gone = await deleteSignup(fx.db, fx.actor, signupId);
    expect(gone.ok).toBe(true);
    await notifyCommitmentCreated(fx.db, commitmentId, editToken);
    expect(await confirmationRows(fx.db, commitmentId)).toBe(0);
  });

  // The email goes after the response, so a cancel can land before it. One can
  // also beat a site that is confirming a held sign-up.
  it('sends nothing once the sign-up is cancelled', async () => {
    const { commitmentId, editToken } = await commitOnce(fx, 'Cancelled before email');
    expect((await cancelOwnCommitment(fx.db, commitmentId, editToken)).ok).toBe(true);
    const send = vi.spyOn(getEmailTransport(), 'send');
    try {
      await notifyCommitmentCreated(fx.db, commitmentId, editToken);
      expect(send).not.toHaveBeenCalled();
    } finally {
      send.mockRestore();
    }
    expect(await confirmationRows(fx.db, commitmentId)).toBe(0);
  });

  it('sends nothing while the sign-up is held, and once it is final, does', async () => {
    const { commitmentId, editToken } = await commitOnce(fx, 'Held before email');
    await fx.db
      .update(commitments)
      .set({ status: 'tentative' })
      .where(eq(commitments.id, commitmentId));
    const send = vi.spyOn(getEmailTransport(), 'send');
    try {
      await notifyCommitmentCreated(fx.db, commitmentId, editToken);
      expect(send).not.toHaveBeenCalled();
      expect(await confirmationRows(fx.db, commitmentId)).toBe(0);

      expect((await confirmHeldCommitment(fx.db, commitmentId)).ok).toBe(true);
      await notifyCommitmentCreated(fx.db, commitmentId, editToken);
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      send.mockRestore();
    }
    expect(await confirmationRows(fx.db, commitmentId)).toBe(1);
  });

  it('sends nothing to a participant without an email', async () => {
    const { commitmentId, participantId, editToken } = await commitOnce(fx, 'No email given');
    await removeParticipantEmail(fx.db, participantId);
    const send = vi.spyOn(getEmailTransport(), 'send');
    try {
      await notifyCommitmentCreated(fx.db, commitmentId, editToken);
      expect(send).not.toHaveBeenCalled();
    } finally {
      send.mockRestore();
    }
    expect(await confirmationRows(fx.db, commitmentId)).toBe(0);
  });

  it('logs a refused address without the address', async () => {
    const { commitmentId, editToken } = await commitOnce(fx, 'Refused address');
    const send = vi.spyOn(getEmailTransport(), 'send').mockRejectedValue(
      Object.assign(
        new Error(
          "Can't send mail - all recipients were rejected: 550 5.1.1 <pat@example.com>: Recipient address rejected",
        ),
        {
          code: 'EENVELOPE',
          responseCode: 550,
          response: '550 5.1.1 <pat@example.com>: Recipient address rejected: User unknown',
          rejected: ['pat@example.com'],
        },
      ),
    );
    // Lines written by the production logger's own serializers and hooks.
    const lines: string[] = [];
    const capture = pino(logOptions, { write: (line: string) => void lines.push(line) });
    const error = vi
      .spyOn(log, 'error')
      .mockImplementation((obj: unknown, msg?: string) => capture.error(obj, msg));
    try {
      await notifyCommitmentCreated(fx.db, commitmentId, editToken);
    } finally {
      send.mockRestore();
      error.mockRestore();
    }
    const logged = lines.join('');
    expect(logged).toContain('confirmation email failed');
    expect(logged).toContain('EENVELOPE');
    expect(logged).not.toContain('pat@example.com');
    expect(await confirmationRows(fx.db, commitmentId)).toBe(0);
  });

  it('swallows an unknown commitment instead of throwing', async () => {
    await expect(
      notifyCommitmentCreated(fx.db, makeId('com'), 'irrelevant'),
    ).resolves.toBeUndefined();
  });

  describe('the email, in the signup’s language', () => {
    const template: SignupTemplate = {
      id: 'confirmation-language',
      fields: [
        {
          ref: 'day',
          label: 'Day',
          fieldType: 'date',
          sortOrder: 0,
          config: { fieldType: 'date' },
        },
        {
          ref: 'start',
          label: 'Start',
          fieldType: 'time',
          sortOrder: 1,
          config: { fieldType: 'time' },
        },
        {
          ref: 'role',
          label: 'Role',
          fieldType: 'text',
          sortOrder: 2,
          config: { fieldType: 'text', maxLength: 100 },
        },
      ],
      slots: [],
    };
    const values = { day: '2026-05-02', start: '13:00', role: 'Front desk' };

    /** The confirmation for one sign-up, as sent; `stored` is written straight into settings. */
    async function confirmation(
      title: string,
      opts: { settings?: Record<string, unknown>; stored?: Record<string, unknown> } = {},
    ) {
      const { signupId, commitmentId, editToken } = await commitOnce(fx, title, {
        settings: opts.settings ?? {},
        template,
        values,
      });
      if (opts.stored) {
        await fx.db
          .update(signups)
          .set({ settings: sql`${signups.settings} || ${JSON.stringify(opts.stored)}::jsonb` })
          .where(eq(signups.id, signupId));
      }
      const send = vi.spyOn(getEmailTransport(), 'send');
      try {
        await notifyCommitmentCreated(fx.db, commitmentId, editToken);
        expect(send).toHaveBeenCalledTimes(1);
        return send.mock.calls[0]![0];
      } finally {
        send.mockRestore();
      }
    }

    /** The email's plain text with its 80-column wrapping undone. */
    const flat = (text: string) => text.replace(/\s+/g, ' ');

    it('is English, as always, for a signup with no language of its own', async () => {
      const mail = await confirmation('Spring fair');
      expect(mail.subject).toBe(
        "You're signed up: Spring fair · Sat, May 2 · 1:00\u00a0PM · Front desk",
      );
      expect(mail.html).toMatch(/<html[^>]* lang="en"/);
      expect(flat(mail.text)).toContain(
        'Thanks Dana Participant, you signed up for Spring fair. Day: Sat, May 2',
      );
      expect(flat(mail.text)).toContain('Keep this email. The button above is how you change');
    });

    it('is Swedish for a Swedish signup', async () => {
      ship('participant', ['en', 'sv']);
      const mail = await confirmation('Vårloppis', { settings: { locale: 'sv' } });
      expect(mail.subject).toBe('Du är anmäld: Vårloppis · lör 2 maj · 13:00 · Front desk');
      expect(mail.html).toMatch(/<html[^>]* lang="sv"/);
      // The body, from the heading to the last line; the slot's labels are
      // the organizer's own.
      expect(flat(mail.text)).toContain(
        'DU ÄR ANMÄLD Tack Dana Participant, du har anmält dig till Vårloppis. Day: lör 2 maj Start: 13:00 Role: Front desk Visa eller ändra din anmälan',
      );
      expect(flat(mail.text)).toContain('Spara det här mejlet.');
      // The preview text inboxes show after the subject is the subject.
      expect(mail.html).toContain(`>${mail.subject}<`);
    });

    it('stays English while the signup’s language has not shipped', async () => {
      shipOnlyEnglish();
      const mail = await confirmation('Loppis', { stored: { locale: OTHER_LOCALE } });
      expect(mail.subject).toBe(
        "You're signed up: Loppis · Sat, May 2 · 1:00\u00a0PM · Front desk",
      );
      expect(mail.html).toMatch(/<html[^>]* lang="en"/);
      expect(flat(mail.text)).toContain('Thanks Dana Participant, you signed up for Loppis.');
    });
  });

  // Someone who stopped reminders never gets one, so a receipt that promised
  // one would be untrue (issue #423).
  describe('what the receipt says about a reminder', () => {
    const promise = /reminder the day before/i;

    it('promises one the day before to someone who gets reminders', async () => {
      expect(await receiptBody(fx, 'Bake sale', false)).toMatch(promise);
    });

    it('promises none to someone who has stopped them', async () => {
      expect(await receiptBody(fx, 'Book swap', true)).not.toMatch(promise);
    });

    it('never mentions one to someone who signs up on the day', async () => {
      expect(await receiptBody(fx, 'Beach clean', false, 6)).not.toMatch(/reminder/i);
    });
  });

  describe('the reminder it promises', () => {
    /**
     * Places a commitment at a known offset from its own creation, then winds
     * both timestamps back so `now` sits where the first eligible scan would
     * be. That is the only way to ask the real question: not "is it due at
     * commit time" — it never is — but "will any later scan ever select it".
     */
    async function agreesWithDispatcher(
      title: string,
      slotMinutesAfterSignup: number,
      hoursSinceSignup: number,
      opts: { optedOut?: boolean } = {},
    ): Promise<{ promised: boolean; dispatched: boolean }> {
      const { commitmentId, participantId } = await commitOnce(fx, title);
      if (opts.optedOut) await stopReminders(fx.db, participantId);
      const signedUpAt = new Date(Date.now() - hoursSinceSignup * 3_600_000);
      const slotAt = new Date(signedUpAt.getTime() + slotMinutesAfterSignup * 60_000);
      await setTimes(fx.db, commitmentId, signedUpAt, slotAt);

      const [participant] = await fx.db
        .select({ remindersOptedOutAt: participants.remindersOptedOutAt })
        .from(participants)
        .where(eq(participants.id, participantId));
      if (!participant) throw new Error('participant not found');
      const promised = willSendReminder({
        signupStatus: 'open',
        sendReminders: true,
        slotAt,
        finalAt: signedUpAt,
        remindersOptedOutAt: participant.remindersOptedOutAt,
      });
      const due = await selectDueReminders(fx.db);
      return { promised, dispatched: due.some((d) => d.commitmentId === commitmentId) };
    }

    it('does not promise one for a slot too soon after signing up', async () => {
      // Sign up at 09:00 for a 09:40 slot. By the time the dispatcher's guard
      // lets the scan reach it, the slot has already happened — so the receipt
      // must not say a reminder is coming.
      const { promised, dispatched } = await agreesWithDispatcher('Slot 40m out', 40, 1.5);
      expect(promised).toBe(false);
      expect(dispatched).toBe(false);
    });

    it('does not promise one for a slot already in the past', async () => {
      const { promised, dispatched } = await agreesWithDispatcher('Slot already gone', -120, 3);
      expect(promised).toBe(false);
      expect(dispatched).toBe(false);
    });

    it('promises one when the dispatcher will in fact send it', async () => {
      const { promised, dispatched } = await agreesWithDispatcher('Slot 26h out', 26 * 60, 8);
      expect(promised).toBe(true);
      expect(dispatched).toBe(true);
    });

    it('promises none for a sign-up less than a day before the slot, and sends none', async () => {
      // Signed up 20 hours before the slot, which is now 18 hours away.
      const { promised, dispatched } = await agreesWithDispatcher('Slot 20h out', 20 * 60, 2);
      expect(promised).toBe(false);
      expect(dispatched).toBe(false);
    });

    it('promises none to someone who stopped reminders, and sends none', async () => {
      // The timing of the 26-hour test above, where a reminder does go out.
      const { promised, dispatched } = await agreesWithDispatcher(
        'Slot 26h out, reminders stopped',
        26 * 60,
        8,
        { optedOut: true },
      );
      expect(promised).toBe(false);
      expect(dispatched).toBe(false);
    });

    /**
     * A sign-up held four days ago and confirmed now, `hoursBeforeSlot` ahead
     * of its slot, with the site sending the usual confirmation. With
     * `endSignup`, the organizer closes or archives the signup while it's held. Returns
     * whether that receipt promises a reminder, and `dueAfter`, which lets
     * time pass and says whether the scan would then pick the sign-up.
     */
    async function confirmHeld(
      title: string,
      hoursBeforeSlot: number,
      endSignup?: typeof closeSignup,
    ) {
      const { signupId, commitmentId, editToken } = await commitOnce(fx, title);
      const slotOfCommitment = sql`${slots.id} = (SELECT ${commitments.slotId} FROM ${commitments} WHERE ${commitments.id} = ${commitmentId})`;
      await fx.db
        .update(commitments)
        .set({ status: 'tentative', createdAt: new Date(Date.now() - 4 * 24 * 3_600_000) })
        .where(eq(commitments.id, commitmentId));
      await fx.db
        .update(slots)
        .set({ slotAt: new Date(Date.now() + hoursBeforeSlot * 3_600_000) })
        .where(slotOfCommitment);
      if (endSignup) expect((await endSignup(fx.db, fx.actor, signupId)).ok).toBe(true);
      expect((await confirmHeldCommitment(fx.db, commitmentId)).ok).toBe(true);

      const send = vi.spyOn(getEmailTransport(), 'send');
      let promised: boolean;
      try {
        await notifyCommitmentCreated(fx.db, commitmentId, editToken);
        expect(send).toHaveBeenCalledTimes(1);
        promised = /reminder/i.test(send.mock.calls[0]?.[0].text ?? '');
      } finally {
        send.mockRestore();
      }

      const dueAfter = async (hours: number): Promise<boolean> => {
        const passed = sql`make_interval(hours => ${hours})`;
        await fx.db
          .update(commitments)
          .set({ createdAt: sql`${commitments.createdAt} - ${passed}` })
          .where(eq(commitments.id, commitmentId));
        await fx.db
          .update(slots)
          .set({ slotAt: sql`${slots.slotAt} - ${passed}` })
          .where(slotOfCommitment);
        await fx.db
          .update(activity)
          .set({ occurredAt: sql`${activity.occurredAt} - ${passed}` })
          .where(eq(activity.signupId, signupId));
        const due = await selectDueReminders(fx.db);
        return due.some((d) => d.commitmentId === commitmentId);
      };
      return { promised, dueAfter };
    }

    it('promises none for a held sign-up confirmed the day itself, and sends none', async () => {
      const { promised, dueAfter } = await confirmHeld('Held, confirmed 9h out', 9);
      expect(promised).toBe(false);
      expect(await dueAfter(0)).toBe(false);
      expect(await dueAfter(8)).toBe(false);
    });

    it('promises one for a held sign-up confirmed 26 hours out, and sends it the day before', async () => {
      const { promised, dueAfter } = await confirmHeld('Held, confirmed 26h out', 26);
      expect(promised).toBe(true);
      expect(await dueAfter(0)).toBe(false);
      expect(await dueAfter(3)).toBe(true);
    });

    // The signup was archived while the sign-up was held: confirming it still
    // works, but the dispatcher sends archived signups no reminders (#1540).
    it('promises none for a held sign-up confirmed after its signup was archived, and sends none', async () => {
      const { promised, dueAfter } = await confirmHeld(
        'Held, archived, confirmed 26h out',
        26,
        archiveSignup,
      );
      expect(promised).toBe(false);
      expect(await dueAfter(3)).toBe(false);
    });

    it('promises one for a held sign-up confirmed after its signup closed, and sends it', async () => {
      const { promised, dueAfter } = await confirmHeld(
        'Held, closed, confirmed 26h out',
        26,
        closeSignup,
      );
      expect(promised).toBe(true);
      expect(await dueAfter(3)).toBe(true);
    });
  });
});
