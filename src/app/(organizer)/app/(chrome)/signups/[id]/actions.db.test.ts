import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { commitments } from '@/db/schema/commitments';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { rateLimits } from '@/db/schema/rate-limits';
import { signups } from '@/db/schema/signups';
import { slots as slotsTable } from '@/db/schema/slots';
import { workspaces } from '@/db/schema/workspaces';
import { OTHER_LOCALE, TEST_LOCALES } from '@/i18n/testing/locales';
import { ship } from '@/i18n/testing/ship';
import { makeId } from '@/lib/ids';
import { getTestTranslator } from '@/i18n/testing/translator';
import type { Actor } from '@/lib/policy';
import { chargeRateLimit, RateLimits } from '@/lib/rate-limit';
import { publishCheckCopy, publishCheckTarget, type PublishCheck } from '@/lib/publish-check';
import type { SiteWords } from '@/lib/site-refusal';
import { SITE_REFUSAL, standInSiteWords } from '@/lib/testing/site-words';
import { commitToSlot } from '@/services/commitments';
import { createSignup, publishSignup, updateSignup } from '@/services/signups';
import type { SignUpChanges } from '@/services/site-rules';
import { addSlot, listSlotsForSignup } from '@/services/slots';
import {
  closeAction,
  closeQuestionAction,
  copySignupAction,
  deleteSignupAction,
  publishAction,
  removeCommitmentAction,
  reopenAction,
  saveSignupSettingsAction,
} from './actions';
import { signupRef } from '@/services/testing/signup-ref';

// The action reads the organizer from the session cookie. Tests hand it one
// directly instead of going through Auth.js, with the language stored on
// their account (none unless a test stores one).
const session = vi.hoisted(() => ({
  actor: { kind: 'anonymous' } as Actor,
  locale: null as string | null,
}));
vi.mock('@/auth/session', () => ({
  requireOrganizerSession: async () => ({ locale: session.locale }),
  toActor: () => session.actor,
}));

// English comes from the catalog. Any other language answers with the key it
// was asked for and the language, whatever its catalog holds so far.
vi.mock('@/i18n/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/server')>()),
  getServerTranslator: (await import('@/i18n/testing/translator')).getTestServerTranslator,
}));

// A site's say in what happens to sign-ups, and its words for its refusals:
// none unless a test gives some, in place of vitest.db.setup.ts's null.
const site = vi.hoisted(() => ({
  changes: null as SignUpChanges | null,
  words: undefined as SiteWords | undefined,
}));
vi.mock('@/site/sign-up-changes', () => ({
  get signUpChanges() {
    return site.changes;
  },
}));
vi.mock('@/i18n/site-words', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/site-words')>()),
  siteWords: () => site.words,
}));

// Next's redirect() throws to end the action; this one throws the address.
class Redirected extends Error {
  constructor(readonly url: string) {
    super(`redirect to ${url}`);
  }
}
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Redirected(url);
  },
}));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath }));

/** Where an action sends the organizer when it ends. */
async function redirectOf(action: () => Promise<unknown>): Promise<string> {
  try {
    await action();
  } catch (e) {
    if (e instanceof Redirected) return e.url;
    throw e;
  }
  throw new Error('the action did not redirect');
}

/**
 * The Settings tab's form as the browser sends it: each choice with the value
 * the tab showed it with. The language is there only once a second language
 * has shipped, as on the tab; `locale: null` is that choice with none picked.
 */
function settingsForm(choices: {
  requireEmail: 'required' | 'optional';
  requireEmailShown: 'required' | 'optional';
  language?: { locale: string | null; shown: string };
}): FormData {
  const form = new FormData();
  form.set('requireEmail', choices.requireEmail);
  form.set('requireEmailShown', choices.requireEmailShown);
  if (choices.language) {
    if (choices.language.locale !== null) form.set('locale', choices.language.locale);
    form.set('localeShown', choices.language.shown);
  }
  return form;
}

describe('saveSignupSettingsAction (db)', () => {
  const db = getDb();
  const organizerId = makeId('org');
  const workspaceId = makeId('ws');
  const slug = `test-${workspaceId.slice(-8).toLowerCase()}`;
  const email = `${slug}@example.test`;
  const owner: Actor = {
    kind: 'organizer',
    id: organizerId,
    email,
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'owner' },
  };
  // requireWorkspaceWrite reads actor.workspaceRoles, so no member row is needed.
  const viewer: Actor = {
    kind: 'organizer',
    id: makeId('org'),
    email: 'viewer@example.test',
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'viewer' },
  };
  let signupId: string;

  const settingsUrl = (id = signupId) => `/app/signups/${id}/settings`;
  const refused = () => `${settingsUrl()}?error=invalid_input`;
  const save = (form: FormData, id = signupId) =>
    redirectOf(() => saveSignupSettingsAction(id, form));
  const stored = async () => {
    const [row] = await db
      .select({ settings: signups.settings })
      .from(signups)
      .where(eq(signups.id, signupId));
    return row?.settings as Record<string, unknown>;
  };
  const updates = async () =>
    (
      await db
        .select({ id: activity.id })
        .from(activity)
        .where(and(eq(activity.signupId, signupId), eq(activity.eventType, 'signup.updated')))
    ).length;

  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await tx.insert(organizers).values({ id: organizerId, email, name: 'Test Org' });
      await tx.insert(workspaces).values({
        id: workspaceId,
        slug,
        name: 'Test Workspace',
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
  });

  // Each test starts from a new signup: email required, and no language of
  // its own, so it follows the instance's (English here).
  beforeEach(async () => {
    revalidatePath.mockClear();
    session.actor = owner;
    const created = await createSignup(db, owner, workspaceId, {
      title: 'Settings tab',
      description: '',
      tags: [],
      visibility: 'unlisted',
      settings: {},
    });
    if (!created.ok) throw new Error(created.error.message);
    signupId = created.value.id;
  });

  afterAll(async () => {
    await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    await db.delete(organizers).where(eq(organizers.id, organizerId));
  });

  it('saves the email choice and comes back saying so', async () => {
    expect(
      await save(settingsForm({ requireEmail: 'optional', requireEmailShown: 'required' })),
    ).toBe(`${settingsUrl()}?saved=1`);
    expect((await stored()).requireEmail).toBe(false);
    expect(revalidatePath).toHaveBeenCalledWith(`/app/signups/${signupId}`, 'layout');

    expect(
      await save(settingsForm({ requireEmail: 'required', requireEmailShown: 'optional' })),
    ).toBe(`${settingsUrl()}?saved=1`);
    expect((await stored()).requireEmail).toBe(true);
  });

  // #899's tophat: with a Save on each card, the language's change was lost
  // when the email card saved.
  it('saves a change to the language and to the email choice with one Save', async () => {
    ship('participant', ['en', 'sv']);
    const before = await updates();
    expect(
      await save(
        settingsForm({
          requireEmail: 'optional',
          requireEmailShown: 'required',
          language: { locale: 'sv', shown: 'en' },
        }),
      ),
    ).toBe(`${settingsUrl()}?saved=1`);
    expect(await stored()).toMatchObject({ requireEmail: false, locale: 'sv' });
    // One save, one row.
    expect(await updates()).toBe(before + 1);
  });

  it('saves a language on its own, leaving the other settings as stored', async () => {
    ship('participant', ['en', 'sv']);
    const before = await stored();
    await save(
      settingsForm({
        requireEmail: 'required',
        requireEmailShown: 'required',
        language: { locale: 'sv', shown: 'en' },
      }),
    );
    expect(await stored()).toEqual({ ...before, locale: 'sv' });
  });

  it('sends only what changed, so it keeps a language changed after the tab loaded', async () => {
    ship('participant', ['en', 'sv']);
    const before = await stored();
    // The tab loads showing English; then account Settings' switch, or an AI
    // assistant, puts the signup in Swedish.
    const elsewhere = await updateSignup(db, owner, signupId, { settings: { locale: 'sv' } });
    if (!elsewhere.ok) throw new Error(elsewhere.error.message);

    expect(
      await save(
        settingsForm({
          requireEmail: 'optional',
          requireEmailShown: 'required',
          language: { locale: 'en', shown: 'en' },
        }),
      ),
    ).toBe(`${settingsUrl()}?saved=1`);
    expect(await stored()).toEqual({ ...before, locale: 'sv', requireEmail: false });
  });

  it('stores no language for a signup that follows the instance’s, when only the email changed', async () => {
    ship('participant', ['en', 'sv']);
    const before = await stored();
    expect(before.locale).toBeUndefined();
    await save(
      settingsForm({
        requireEmail: 'optional',
        requireEmailShown: 'required',
        language: { locale: 'en', shown: 'en' },
      }),
    );
    expect(await stored()).toEqual({ ...before, requireEmail: false });
  });

  it('refuses a language that hasn’t shipped with the tab’s usual error, and writes nothing', async () => {
    ship('participant', ['en', 'sv']);
    const before = await stored();
    const updatesBefore = await updates();
    for (const locale of ['xx', 'EN', 'en-GB']) {
      expect(
        await save(
          settingsForm({
            requireEmail: 'optional',
            requireEmailShown: 'required',
            language: { locale, shown: 'en' },
          }),
        ),
      ).toBe(refused());
    }
    // The email choice saved with it isn't kept either.
    expect(await stored()).toEqual(before);
    expect(await updates()).toBe(updatesBefore);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('refuses a form that showed the language but sends none, rather than clearing it', async () => {
    ship('participant', ['en', 'sv']);
    await save(
      settingsForm({
        requireEmail: 'required',
        requireEmailShown: 'required',
        language: { locale: 'sv', shown: 'en' },
      }),
    );
    revalidatePath.mockClear();

    expect(
      await save(
        settingsForm({
          requireEmail: 'required',
          requireEmailShown: 'required',
          language: { locale: null, shown: 'sv' },
        }),
      ),
    ).toBe(refused());
    expect((await stored()).locale).toBe('sv');
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  // The write guard throws for a viewer rather than returning a Result.
  it('refuses a viewer by code, not the service text, and writes nothing, changed or not', async () => {
    const before = await stored();
    const updatesBefore = await updates();
    session.actor = viewer;
    for (const requireEmail of ['optional', 'required'] as const) {
      const url = await save(settingsForm({ requireEmail, requireEmailShown: 'required' }));
      expect(url).toBe(`${settingsUrl()}?error=forbidden`);
      expect(url).not.toMatch(/saved|cannot%20modify/);
    }
    expect(await stored()).toEqual(before);
    expect(await updates()).toBe(updatesBefore);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('sends back a signup that is gone as not_found', async () => {
    expect(
      await save(
        settingsForm({ requireEmail: 'optional', requireEmailShown: 'required' }),
        'sig_nope',
      ),
    ).toBe(`${settingsUrl('sig_nope')}?error=not_found`);
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

// The same tab's Delete, whose refusal reads like Save's.
describe('deleteSignupAction (db)', () => {
  it('sends back a signup that is gone as not_found, not the service text', async () => {
    session.actor = {
      kind: 'organizer',
      id: makeId('org'),
      email: 'pat@example.test',
      workspaceIds: [],
      workspaceRoles: {},
    };
    const url = await redirectOf(() => deleteSignupAction('sig_nope'));
    expect(url).toBe(`/app/signups/sig_nope/settings?error=not_found`);
    expect(url).not.toMatch(/signup%20not%20found/);
  });
});

// A viewer's refusal is thrown by the policy guard, not returned. Each action
// turns it into a message rather than letting it reach the error page.
describe('a viewer choosing Publish, Close, Reopen or Delete (db)', () => {
  const db = getDb();
  const organizerId = makeId('org');
  const workspaceId = makeId('ws');
  const slug = `test-${workspaceId.slice(-8).toLowerCase()}`;
  const owner: Actor = {
    kind: 'organizer',
    id: organizerId,
    email: `${slug}@example.test`,
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'owner' },
  };
  const viewer: Actor = {
    kind: 'organizer',
    id: makeId('org'),
    email: 'viewer@example.test',
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'viewer' },
  };
  let signupId: string;

  const row = async () => {
    const [found] = await db
      .select({ status: signups.status, deletedAt: signups.deletedAt })
      .from(signups)
      .where(eq(signups.id, signupId));
    return found;
  };

  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await tx.insert(organizers).values({ id: organizerId, email: owner.email, name: 'Test Org' });
      await tx.insert(workspaces).values({
        id: workspaceId,
        slug,
        name: 'Test Workspace',
        type: 'personal',
        plan: 'free',
      });
    });
    const created = await createSignup(db, owner, workspaceId, {
      title: 'Viewer refusals',
      description: '',
      tags: [],
      visibility: 'unlisted',
      settings: {},
    });
    if (!created.ok) throw new Error(created.error.message);
    signupId = created.value.id;
    // Something to sign up for, so Publish's check lets it through.
    const slot = await addSlot(db, owner, signupId, { values: { what: 'Juice' }, capacity: 1 });
    if (!slot.ok) throw new Error(slot.error.message);
  });

  afterAll(async () => {
    await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    await db.delete(organizers).where(eq(organizers.id, organizerId));
  });

  beforeEach(() => {
    revalidatePath.mockClear();
  });

  it('Publish says the viewer can’t edit and leaves the draft as it was', async () => {
    session.actor = viewer;
    expect(await publishAction(signupId)).toEqual({ error: "You don't have edit access." });
    expect((await row())?.status).toBe('draft');
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('Publish says it published and re-renders the signup where it was pressed', async () => {
    session.actor = owner;
    expect(await publishAction(signupId)).toEqual({ published: true });
    expect((await row())?.status).toBe('open');
    expect(revalidatePath).toHaveBeenCalledWith(`/app/signups/${signupId}`, 'layout');
  });

  it('Publish on a signup that’s already open asks for a reload', async () => {
    session.actor = owner;
    expect(await publishAction(signupId)).toEqual({
      error: 'This signup changed since the page loaded. Reload to see the latest.',
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('Close says the viewer can’t edit and leaves the signup open', async () => {
    session.actor = viewer;
    expect(await closeAction(signupId)).toEqual({ error: "You don't have edit access." });
    expect((await row())?.status).toBe('open');
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('Close on a signup that’s no longer open asks for a reload', async () => {
    session.actor = owner;
    expect(await closeAction(signupId)).toBeNull();
    expect((await row())?.status).toBe('closed');
    expect(await closeAction(signupId)).toEqual({
      error: 'This signup changed since the page loaded. Reload to see the latest.',
    });
  });

  it('Reopen says the viewer can’t edit and leaves the signup closed', async () => {
    session.actor = viewer;
    expect(await reopenAction(signupId)).toEqual({ error: "You don't have edit access." });
    expect((await row())?.status).toBe('closed');
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('Reopen opens a closed signup again and re-renders it where it was pressed', async () => {
    session.actor = owner;
    expect(await reopenAction(signupId)).toBeNull();
    expect((await row())?.status).toBe('open');
    expect(revalidatePath).toHaveBeenCalledWith(`/app/signups/${signupId}`, 'layout');
    const reopened = await db
      .select({ payload: activity.payload })
      .from(activity)
      .where(and(eq(activity.signupId, signupId), eq(activity.eventType, 'signup.reopened')));
    expect(reopened.map((r) => r.payload)).toEqual([{ from: 'closed', to: 'open' }]);
  });

  it('Reopen on a signup that’s already open asks for a reload', async () => {
    session.actor = owner;
    expect(await reopenAction(signupId)).toEqual({
      error: 'This signup changed since the page loaded. Reload to see the latest.',
    });
    expect((await row())?.status).toBe('open');
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('Delete comes back to Settings saying the viewer can’t edit', async () => {
    session.actor = viewer;
    const url = await redirectOf(() => deleteSignupAction(signupId));
    expect(url).toBe(`/app/signups/${signupId}/settings?error=forbidden`);
    expect((await row())?.deletedAt).toBeNull();
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

// Publish checks a draft as it's stored before publishing it (#503).
describe('Publish’s check (db)', () => {
  const db = getDb();
  const organizerId = makeId('org');
  const workspaceId = makeId('ws');
  const slug = `test-${workspaceId.slice(-8).toLowerCase()}`;
  const owner: Actor = {
    kind: 'organizer',
    id: organizerId,
    email: `${slug}@example.test`,
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'owner' },
  };
  const viewer: Actor = {
    kind: 'organizer',
    id: makeId('org'),
    email: 'viewer@example.test',
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'viewer' },
  };

  /**
   * A fresh draft. The default template gives it What and Date and one empty
   * slot; the empty one gives it neither. `slots` adds slots after that.
   */
  async function draft(
    slots: Record<string, unknown>[] = [],
    { empty = false }: { empty?: boolean } = {},
  ): Promise<{ id: string; slotIds: string[] }> {
    const created = await createSignup(
      db,
      owner,
      workspaceId,
      {
        title: 'Check before publishing',
        description: '',
        tags: [],
        visibility: 'unlisted',
        settings: {},
      },
      empty ? { template: { id: 'empty', fields: [], slots: [] } } : {},
    );
    if (!created.ok) throw new Error(created.error.message);
    const slotIds: string[] = [];
    for (const values of slots) {
      const slot = await addSlot(db, owner, created.value.id, { values, capacity: 1 });
      if (!slot.ok) throw new Error(slot.error.message);
      slotIds.push(slot.value.id);
    }
    return { id: created.value.id, slotIds };
  }

  const statusOf = async (id: string) => {
    const [found] = await db
      .select({ status: signups.status })
      .from(signups)
      .where(eq(signups.id, id));
    return found?.status;
  };
  const slotsOf = async (id: string) =>
    (
      await db
        .select({ id: slotsTable.id, sortOrder: slotsTable.sortOrder })
        .from(slotsTable)
        .where(eq(slotsTable.signupId, id))
    )
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((s) => s.id);
  const answer = (check: PublishCheck) => ({
    check,
    copy: publishCheckCopy(check, getTestTranslator('organizer.signup.check')),
    target: publishCheckTarget(check),
  });

  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await tx.insert(organizers).values({ id: organizerId, email: owner.email, name: 'Test Org' });
      await tx.insert(workspaces).values({
        id: workspaceId,
        slug,
        name: 'Test Workspace',
        type: 'personal',
        plan: 'free',
      });
    });
  });

  afterAll(async () => {
    await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    await db.delete(organizers).where(eq(organizers.id, organizerId));
  });

  beforeEach(() => {
    revalidatePath.mockClear();
    session.actor = owner;
  });

  it('stops a draft with no slots and leaves it a draft', async () => {
    const { id } = await draft([], { empty: true });
    expect(await publishAction(id)).toEqual(answer({ kind: 'no_slots' }));
    expect(await statusOf(id)).toBe('draft');
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('stops a draft with slots but no fields', async () => {
    const { id } = await draft([{}], { empty: true });
    expect(await publishAction(id)).toEqual(answer({ kind: 'no_fields' }));
    expect(await statusOf(id)).toBe('draft');
  });

  it('stops a draft whose every slot is empty, pointing at the first', async () => {
    const { id } = await draft([{ what: '  ' }]);
    const [first] = await slotsOf(id);
    expect(await publishAction(id)).toEqual(
      answer({ kind: 'all_blank', slotId: first!, slotCount: 2 }),
    );
    expect(await statusOf(id)).toBe('draft');
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('publishes a draft whose slots say TBD, with no stop: the organizer may mean it', async () => {
    const { id } = await draft([
      { what: 'Setup', date: '2026-11-14' },
      { what: 'Cashier TBD', date: '2026-11-14' },
    ]);
    expect(await publishAction(id)).toEqual({ published: true });
    expect(await statusOf(id)).toBe('open');
    expect(revalidatePath).toHaveBeenCalledWith(`/app/signups/${id}`, 'layout');
  });

  it('refuses a viewer before checking anything', async () => {
    const { id } = await draft();
    session.actor = viewer;
    expect(await publishAction(id)).toEqual({ error: "You don't have edit access." });
    expect(await statusOf(id)).toBe('draft');
  });

  it('doesn’t check a signup that’s no longer a draft: it asks for a reload', async () => {
    // Published by an AI assistant, say, which publishes without the check.
    const { id } = await draft();
    const published = await publishSignup(db, owner, id);
    if (!published.ok) throw new Error(published.error.message);
    expect(await publishAction(id)).toEqual({
      error: 'This signup changed since the page loaded. Reload to see the latest.',
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  // #525 counts refused publishes. The check now stops what the service used
  // to refuse, so it writes the same row.
  describe('signup.publish_refused', () => {
    const refusalRows = async (id: string) =>
      db
        .select({ payload: activity.payload, actorId: activity.actorId })
        .from(activity)
        .where(and(eq(activity.signupId, id), eq(activity.eventType, 'signup.publish_refused')));
    const refusals = async (id: string) => (await refusalRows(id)).map((row) => row.payload);

    it.each<[string, () => Promise<{ id: string }>, Record<string, unknown>]>([
      ['no slots', () => draft([], { empty: true }), { code: 'conflict', reason: 'no_slots' }],
      ['no fields', () => draft([{}], { empty: true }), { code: 'conflict', reason: 'no_fields' }],
      ['every slot empty', () => draft(), { code: 'conflict', reason: 'all_blank' }],
    ])('writes one row when the check stops %s', async (_name, make, payload) => {
      const { id } = await make();
      await publishAction(id);
      // By the organizer who pressed Publish and share.
      expect(await refusalRows(id)).toEqual([{ payload, actorId: organizerId }]);
    });

    it('writes nothing for a slot still saying TBD, which publishes', async () => {
      const { id } = await draft([{ what: 'Cashier TBD' }]);
      expect(await publishAction(id)).toEqual({ published: true });
      expect(await refusals(id)).toEqual([]);
    });

    it('writes nothing for a viewer, who is refused before the check', async () => {
      const { id } = await draft();
      session.actor = viewer;
      await publishAction(id);
      expect(await refusals(id)).toEqual([]);
    });

    it('still comes from the service when it refuses a publish the check didn’t see', async () => {
      // The MCP tool and the REST API publish through the service alone.
      const { id } = await draft([], { empty: true });
      const refused = await publishSignup(db, owner, id);
      expect(refused.ok).toBe(false);
      expect(await refusals(id)).toEqual([{ code: 'conflict', reason: 'no_slots' }]);
    });
  });

  it('records a slot still saying TBD’s publish as any other', async () => {
    const { id } = await draft([{ what: 'Cashier TBD' }]);
    await publishAction(id);
    const published = await db
      .select({ payload: activity.payload })
      .from(activity)
      .where(and(eq(activity.signupId, id), eq(activity.eventType, 'signup.published')));
    expect(published.map((row) => row.payload)).toEqual([{ from: 'draft', to: 'open' }]);
  });
});

describe('closeQuestionAction (db)', () => {
  const db = getDb();
  const organizerId = makeId('org');
  const workspaceId = makeId('ws');
  const slug = `test-${workspaceId.slice(-8).toLowerCase()}`;
  const owner: Actor = {
    kind: 'organizer',
    id: organizerId,
    email: `${slug}@example.test`,
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'owner' },
  };
  const after = " People can't sign up until you reopen it.";
  let signupId: string;
  let slotId: string;

  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await tx.insert(organizers).values({ id: organizerId, email: owner.email, name: 'Test Org' });
      await tx.insert(workspaces).values({
        id: workspaceId,
        slug,
        name: 'Test Workspace',
        type: 'personal',
        plan: 'free',
      });
    });
    // A new signup starts with one empty slot of 1 spot; this adds one of 4.
    const created = await createSignup(db, owner, workspaceId, {
      title: 'Close question',
      description: '',
      tags: [],
      visibility: 'unlisted',
      settings: {},
    });
    if (!created.ok) throw new Error(created.error.message);
    signupId = created.value.id;
    const slot = await addSlot(db, owner, signupId, { values: { what: 'Juice' }, capacity: 4 });
    if (!slot.ok) throw new Error(slot.error.message);
    slotId = slot.value.id;
    const published = await publishSignup(db, owner, signupId);
    if (!published.ok) throw new Error(published.error.message);
  });

  afterAll(async () => {
    await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    await db.delete(organizers).where(eq(organizers.id, organizerId));
  });

  beforeEach(() => {
    revalidatePath.mockClear();
  });

  it('asks from the spots taken now, and revalidates nothing', async () => {
    session.actor = owner;
    expect(await closeQuestionAction(signupId)).toEqual({
      question: `Nobody has signed up yet.${after}`,
    });

    const commit = await commitToSlot(db, slotId, {
      name: 'Sam Example',
      email: `sam-${slug}@example.test`,
      quantity: 1,
    });
    if (!commit.ok) throw new Error(commit.error.message);
    expect(await closeQuestionAction(signupId)).toEqual({
      question: `4 of 5 spots are still open.${after} Everyone already signed up keeps their spot.`,
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('comes back with a refusal, not an error, for someone who can’t see the signup', async () => {
    // What Close signup itself would say next.
    session.actor = { kind: 'anonymous' };
    expect(await closeQuestionAction(signupId)).toEqual({
      error: "Couldn't close the signup. Try again.",
    });

    session.actor = owner;
    expect(await closeQuestionAction('sig_nope')).toEqual({
      error: 'This signup is no longer available.',
    });
  });
});

describe('removeCommitmentAction (db)', () => {
  const db = getDb();
  const organizerId = makeId('org');
  const workspaceId = makeId('ws');
  const slug = `test-${workspaceId.slice(-8).toLowerCase()}`;
  const owner: Actor = {
    kind: 'organizer',
    id: organizerId,
    email: `${slug}@example.test`,
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'owner' },
  };
  const viewer: Actor = {
    kind: 'organizer',
    id: makeId('org'),
    email: 'viewer@example.test',
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'viewer' },
  };
  let signupId: string;
  let commitmentId: string;

  const status = async () => {
    const [found] = await db
      .select({ status: commitments.status })
      .from(commitments)
      .where(eq(commitments.id, commitmentId));
    return found?.status;
  };

  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await tx.insert(organizers).values({ id: organizerId, email: owner.email, name: 'Test Org' });
      await tx.insert(workspaces).values({
        id: workspaceId,
        slug,
        name: 'Test Workspace',
        type: 'personal',
        plan: 'free',
      });
    });
    const created = await createSignup(db, owner, workspaceId, {
      title: 'Remove refusals',
      description: '',
      tags: [],
      visibility: 'unlisted',
      settings: {},
    });
    if (!created.ok) throw new Error(created.error.message);
    signupId = created.value.id;
    const slot = await addSlot(db, owner, signupId, { values: { what: 'Juice' }, capacity: 2 });
    if (!slot.ok) throw new Error(slot.error.message);
    const published = await publishSignup(db, owner, signupId);
    if (!published.ok) throw new Error(published.error.message);
    const commit = await commitToSlot(db, slot.value.id, {
      name: 'Sam Example',
      email: `sam-${slug}@example.test`,
      quantity: 1,
    });
    if (!commit.ok) throw new Error(commit.error.message);
    commitmentId = commit.value.commitment.id;
  });

  afterAll(async () => {
    await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    await db.delete(organizers).where(eq(organizers.id, organizerId));
  });

  beforeEach(() => {
    revalidatePath.mockClear();
    session.locale = null;
  });

  it('tells a viewer they can’t edit, in English with no language stored, and leaves the person on', async () => {
    session.actor = viewer;
    expect(await removeCommitmentAction(signupId, commitmentId)).toEqual({
      error: "You don't have edit access.",
    });
    expect(await status()).toBe('confirmed');
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each(TEST_LOCALES)(
    'words each refusal in the language stored on the organizer’s account, %s',
    async (locale) => {
      ship('organizer', ['en', locale]);
      session.locale = locale;
      session.actor = viewer;
      expect(await removeCommitmentAction(signupId, commitmentId)).toEqual({
        error: `organizer.errors.code.forbidden in ${locale}`,
      });
      session.actor = owner;
      expect(await removeCommitmentAction(signupId, 'com_nope')).toEqual({
        error: `organizer.responses.remove.refusal.notFound in ${locale}`,
      });
      expect(await status()).toBe('confirmed');
    },
  );

  describe('when the site’s own rule refuses', () => {
    beforeEach(() => {
      session.actor = owner;
      const { message, details } = SITE_REFUSAL;
      site.changes = { within: async () => ({ kind: 'refuse', message, ...details }) };
      site.words = standInSiteWords();
    });
    afterEach(() => {
      site.changes = null;
      site.words = undefined;
    });

    it('Remove says so in the site’s words and leaves the person on', async () => {
      expect(await removeCommitmentAction(signupId, commitmentId)).toEqual({
        error: 'Only Chess club members can sign up here.',
      });
      expect(await status()).toBe('confirmed');
      expect(revalidatePath).not.toHaveBeenCalled();
    });

    it('Delete comes back to Settings with the reason, which that page puts into words', async () => {
      expect(await redirectOf(() => deleteSignupAction(signupId))).toBe(
        `/app/signups/${signupId}/settings?error=conflict&reason=site.members_only`,
      );
      expect(await status()).toBe('confirmed');
    });
  });

  it('takes the person off and re-renders the signup', async () => {
    session.actor = owner;
    expect(await removeCommitmentAction(signupId, commitmentId)).toBeNull();
    expect(await status()).toBe('cancelled');
    expect(revalidatePath).toHaveBeenCalledWith(`/app/signups/${signupId}`, 'layout');
  });
});

// The same tab's Make a copy, under Run it again.
describe('copySignupAction (db)', () => {
  const db = getDb();
  const organizerId = makeId('org');
  const workspaceId = makeId('ws');
  const slug = `test-${workspaceId.slice(-8).toLowerCase()}`;
  const owner: Actor = {
    kind: 'organizer',
    id: organizerId,
    email: `${slug}@example.test`,
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'owner' },
  };
  const viewer: Actor = {
    kind: 'organizer',
    id: makeId('org'),
    email: 'viewer@example.test',
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: 'viewer' },
  };
  const quota = RateLimits.signupCreatePerOrganizer;
  const charged = and(eq(rateLimits.bucket, quota.bucket), eq(rateLimits.subject, organizerId));
  let signupId: string;

  /**
   * The card's form as the browser sends it; a blank New first date sends an
   * empty string. A card reached by Run it again also sends where it was
   * chosen, from the tab's address.
   */
  function copyForm(title: string, firstDate = '', via?: string): FormData {
    const form = new FormData();
    form.set('title', title);
    form.set('firstDate', firstDate);
    if (via !== undefined) form.set('via', via);
    return form;
  }
  const createdPayload = async (id: string) => {
    const [row] = await db
      .select({ payload: activity.payload })
      .from(activity)
      .where(and(eq(activity.signupId, id), eq(activity.eventType, 'signup.created')));
    return row?.payload as Record<string, unknown> | undefined;
  };
  const copy = (form: FormData, id = signupId) => redirectOf(() => copySignupAction(id, form));
  const titled = async (title: string) =>
    db
      .select({ id: signups.id })
      .from(signups)
      .where(and(eq(signups.workspaceId, workspaceId), eq(signups.title, title)));
  const refusedTo = (query: string, id = signupId) =>
    `/app/signups/${id}/settings?${query}#use-again`;

  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await tx.insert(organizers).values({ id: organizerId, email: owner.email, name: 'Test Org' });
      await tx.insert(workspaces).values({
        id: workspaceId,
        slug,
        name: 'Test Workspace',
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
    // A new signup's What and Date fields, with two slots a week apart.
    const created = await createSignup(db, owner, workspaceId, { title: 'Snack duty' });
    if (!created.ok) throw new Error(created.error.message);
    signupId = created.value.id;
    const [empty] = await listSlotsForSignup(db, await signupRef(db, signupId));
    await db.delete(slotsTable).where(eq(slotsTable.id, empty!.id));
    for (const values of [
      { what: 'Fruit', date: '2026-04-04' },
      { what: 'Drinks', date: '2026-04-11' },
    ]) {
      const added = await addSlot(db, owner, signupId, { values, capacity: 2 });
      if (!added.ok) throw new Error(added.error.message);
    }
  });

  beforeEach(async () => {
    session.actor = owner;
    session.locale = null;
    await db.delete(rateLimits).where(charged);
  });

  afterAll(async () => {
    await db.delete(rateLimits).where(charged);
    await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    await db.delete(organizers).where(eq(organizers.id, organizerId));
  });

  it('makes the copy, with the dates moved, and goes to its Build tab', async () => {
    const url = await copy(copyForm('Snack duty — Fall', '2099-09-05'));
    const [made] = await titled('Snack duty — Fall');
    expect(url).toBe(`/app/signups/${made!.id}/build`);
    const moved = (await listSlotsForSignup(db, await signupRef(db, made!.id))).map(
      (slot) => slot.values,
    );
    expect(moved).toEqual([
      { what: 'Fruit', date: '2099-09-05' },
      { what: 'Drinks', date: '2099-09-12' },
    ]);
    const [used] = await db.select({ count: rateLimits.count }).from(rateLimits).where(charged);
    expect(used?.count).toBe(1);
  });

  it('comes back with a first date that has passed, and what was typed, and copies nothing', async () => {
    const url = await copy(copyForm('Snack duty — Too late', '2025-01-04'));
    expect(url).toBe(
      refusedTo(
        'copyError=invalid_input&copyReason=first_date_passed&copyTitle=Snack+duty+%E2%80%94+Too+late&copyFirstDate=2025-01-04',
      ),
    );
    expect(await titled('Snack duty — Too late')).toHaveLength(0);
    expect(await db.select().from(rateLimits).where(charged)).toHaveLength(0);
  });

  it('keeps the dates when New first date is left blank', async () => {
    const url = await copy(copyForm('Snack duty — Same dates'));
    const [made] = await titled('Snack duty — Same dates');
    expect(url).toBe(`/app/signups/${made!.id}/build`);
    const kept = (await listSlotsForSignup(db, await signupRef(db, made!.id))).map(
      (slot) => slot.values.date,
    );
    expect(kept).toEqual(['2026-04-04', '2026-04-11']);
  });

  // The signup stores no language and reads in English (the test
  // environment sets no DEFAULT_LOCALE); its organizer's account has since
  // chosen another. The copy reads as the original does.
  it('makes the copy in the language the original reads in, not the organizer’s', async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    session.locale = OTHER_LOCALE;
    await copy(copyForm('Snack duty — In English'));
    const [made] = await titled('Snack duty — In English');
    const [row] = await db
      .select({ settings: signups.settings })
      .from(signups)
      .where(eq(signups.id, made!.id));
    expect(row?.settings.locale).toBe('en');
  });

  it('comes back to the card with a viewer’s refusal as its code, and copies nothing', async () => {
    session.actor = viewer;
    expect(await copy(copyForm('Viewer copy'))).toBe(
      refusedTo('copyError=forbidden&copyTitle=Viewer+copy'),
    );
    expect(await titled('Viewer copy')).toHaveLength(0);
  });

  it('comes back with the reason a title is refused, and what was typed', async () => {
    expect(await copy(copyForm(' a ', '2099-09-05'))).toBe(
      refusedTo(
        'copyError=invalid_input&copyReason=title_too_short&copyTitle=+a+&copyFirstDate=2099-09-05',
      ),
    );
  });

  it('comes back with a signup that is gone as not_found', async () => {
    expect(await copy(copyForm('From nowhere'), 'sig_nope')).toBe(
      refusedTo('copyError=not_found&copyTitle=From+nowhere', 'sig_nope'),
    );
  });

  it('records where Run it again was chosen on the copy’s signup.created', async () => {
    await copy(copyForm('Snack duty — From the menu', '', 'menu'));
    const [made] = await titled('Snack duty — From the menu');
    expect(await createdPayload(made!.id)).toMatchObject({ templateId: 'copy', via: 'menu' });
  });

  // The tab's address is anyone's to write; only the closed list is recorded.
  it.each([['email'], ['HEADER'], ['']])('drops %j, and still makes the copy', async (via) => {
    const title = `Snack duty — Via ${JSON.stringify(via)}`;
    const url = await copy(copyForm(title, '', via));
    const [made] = await titled(title);
    expect(url).toBe(`/app/signups/${made!.id}/build`);
    expect(await createdPayload(made!.id)).not.toHaveProperty('via');
  });

  it('keeps where Run it again was chosen when it comes back refused', async () => {
    session.actor = viewer;
    expect(await copy(copyForm('Viewer copy', '', 'header'))).toBe(
      refusedTo('copyError=forbidden&copyTitle=Viewer+copy&via=header'),
    );
  });

  it('comes back with the minutes to wait once the create quota is used up', async () => {
    await chargeRateLimit(db, quota, organizerId, quota.max);
    const url = await copy(copyForm('One too many'));
    expect(url).toMatch(
      new RegExp(
        `^/app/signups/${signupId}/settings\\?copyError=rate_limited&copyWait=\\d+&copyTitle=One\\+too\\+many#use-again$`,
      ),
    );
    expect(await titled('One too many')).toHaveLength(0);
  });
});
