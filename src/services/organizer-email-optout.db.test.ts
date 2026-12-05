import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { organizers } from '@/db/schema/organizers';
import { makeId } from '@/lib/ids';
import { editTokenFor } from '@/lib/token';
import {
  organizerEmailOptOutTokenFor,
  optInToOrganizerEmails,
  optOutOfOrganizerEmails,
  previewOrganizerEmailOptOut,
} from './organizer-email-optout';
import { reminderOptOutTokenFor } from './reminder-optout';

describe('organizer email opt-out (db)', () => {
  const db = getDb();
  const organizerId = makeId('org');
  const otherId = makeId('org');
  const email = `${organizerId.slice(-10).toLowerCase()}@example.test`;
  const token = organizerEmailOptOutTokenFor(organizerId);

  const optedOutAt = async (id = organizerId) => {
    const [row] = await db
      .select({ at: organizers.organizerEmailsOptedOutAt })
      .from(organizers)
      .where(eq(organizers.id, id));
    return row?.at ?? null;
  };
  const rows = async (eventType: 'organizer_email.opted_out' | 'organizer_email.opted_in') =>
    db
      .select({
        actorType: activity.actorType,
        signupId: activity.signupId,
        workspaceId: activity.workspaceId,
        payload: activity.payload,
      })
      .from(activity)
      .where(and(eq(activity.actorId, organizerId), eq(activity.eventType, eventType)));

  beforeAll(async () => {
    await db.insert(organizers).values([
      { id: organizerId, email, name: 'Organizer Optout Org' },
      { id: otherId, email: `${otherId.slice(-10).toLowerCase()}@example.test` },
    ]);
  });

  afterAll(async () => {
    await db.delete(activity).where(eq(activity.actorId, organizerId));
    await db.delete(organizers).where(eq(organizers.id, organizerId));
    await db.delete(organizers).where(eq(organizers.id, otherId));
  });

  it('shows whose emails a valid link turns off', async () => {
    const preview = await previewOrganizerEmailOptOut(db, organizerId, token);
    expect(preview).toEqual({
      ok: true,
      value: { organizerId, email, locale: null, optedOut: false },
    });
  });

  it('refuses a wrong token before it reads anything', async () => {
    // A database that throws on any use: the refusal must come first.
    const untouchable = new Proxy({} as typeof db, {
      get: () => {
        throw new Error('the database was read');
      },
    });
    for (const call of [
      previewOrganizerEmailOptOut,
      optOutOfOrganizerEmails,
      optInToOrganizerEmails,
    ]) {
      const result = await call(untouchable, organizerId, 'not-a-token');
      expect(result.ok ? null : result.error.code).toBe('forbidden');
    }
  });

  it('refuses a wrong token, another organizer’s, and a reminder link’s, changing nothing', async () => {
    for (const bad of [
      'not-a-token',
      organizerEmailOptOutTokenFor(otherId),
      reminderOptOutTokenFor(organizerId),
      editTokenFor(organizerId),
    ]) {
      const result = await optOutOfOrganizerEmails(db, organizerId, bad);
      expect(result.ok ? null : result.error.code).toBe('forbidden');
    }
    expect(await optedOutAt()).toBeNull();
    expect(await rows('organizer_email.opted_out')).toHaveLength(0);
  });

  it('is not found for an organizer that does not exist, even with their token', async () => {
    const ghost = makeId('org');
    const result = await optOutOfOrganizerEmails(db, ghost, organizerEmailOptOutTokenFor(ghost));
    expect(result.ok ? null : result.error.code).toBe('not_found');
  });

  it('turns the emails off once, however many times it is asked', async () => {
    const first = await optOutOfOrganizerEmails(db, organizerId, token);
    expect(first.ok && first.value.optedOut).toBe(true);
    const at = await optedOutAt();
    expect(at).not.toBeNull();

    // A double submit, or a provider's one-click after the person's click.
    await Promise.all([
      optOutOfOrganizerEmails(db, organizerId, token),
      optOutOfOrganizerEmails(db, organizerId, token),
    ]);
    expect(await optedOutAt()).toEqual(at);
    expect(await rows('organizer_email.opted_out')).toEqual([
      { actorType: 'organizer', signupId: null, workspaceId: null, payload: {} },
    ]);
    // Only this organizer's switch.
    expect(await optedOutAt(otherId)).toBeNull();
  });

  it('turns it back on from the same link', async () => {
    const result = await optInToOrganizerEmails(db, organizerId, token);
    expect(result.ok && result.value.optedOut).toBe(false);
    expect(await optedOutAt()).toBeNull();
    await optInToOrganizerEmails(db, organizerId, token);
    expect(await rows('organizer_email.opted_in')).toHaveLength(1);
  });
});
