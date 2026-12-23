import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { activity } from '@/db/schema/activity';
import { commitments } from '@/db/schema/commitments';
import { workspaceMembers } from '@/db/schema/members';
import { organizers } from '@/db/schema/organizers';
import { signups } from '@/db/schema/signups';
import { slots } from '@/db/schema/slots';
import { workspaces } from '@/db/schema/workspaces';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { ship, shipOnlyEnglish } from '@/i18n/testing/ship';
import { getTranslator } from '@/i18n/translator';
import { makeId } from '@/lib/ids';
import { WORKSPACE_LIST_LIMIT } from '@/schemas/signups';
import type { Actor, WorkspaceRole } from '@/lib/policy';
import type { SignupTemplate } from '@/lib/signup-templates';
import { listFieldsForSignup } from '@/services/slot-fields';
import { addSlot, deleteSlot } from '@/services/slots';
import { settle, untilServiceBlockedOn, whileSigningUp } from '@/services/testing/locks';
import { commitToSlot, committedBySlot } from '@/services/commitments';
import { getSignupRowForOrganizer } from '@/services/locks';
import { requiresEmail } from '@/schemas/signups';
import {
  archiveSignup,
  closeSignup,
  countSignupsForWorkspace,
  createSignup,
  deleteSignup,
  findDraftForOrganizer,
  getPublicSignup,
  getSignupForOrganizer,
  getResponsesForOrganizer,
  getSignupRowBySlug,
  listActivity,
  listSignupSummariesForWorkspace,
  listSignupSummaryPageForWorkspace,
  listSignupsForWorkspace,
  publishSignup,
  recordPublishCheck,
  reopenSignup,
  updateSignup,
} from '@/services/signups';
import { signupRef } from '@/services/testing/signup-ref';

// The instance's DEFAULT_LOCALE as a test sets it (getEnv() parses the
// environment once): unset unless a test sets it.
const instance = vi.hoisted(() => ({ defaultLocale: undefined as string | undefined }));
vi.mock('@/i18n/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/server')>()),
  instanceDefaultLocale: () => instance.defaultLocale,
}));

interface Fixture {
  db: Db;
  workspaceId: string;
  organizerId: string;
  actor: Actor;
}

async function setupWorkspace(role: WorkspaceRole = 'owner'): Promise<Fixture> {
  const db = getDb();
  const organizerId = makeId('org');
  const workspaceId = makeId('ws');
  const memberId = makeId('mem');
  const slug = `test-${workspaceId.slice(-8).toLowerCase()}`;
  const email = `${slug}@example.test`;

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
      id: memberId,
      workspaceId,
      organizerId,
      role,
      status: 'active',
    });
  });

  const actor: Actor = {
    kind: 'organizer',
    id: organizerId,
    email,
    workspaceIds: [workspaceId],
    workspaceRoles: { [workspaceId]: role },
  };

  return { db, workspaceId, organizerId, actor };
}

async function teardownWorkspace(db: Db, workspaceId: string, organizerId: string): Promise<void> {
  // Cascade order: activity & members & signups (and slots via signups) cascade from workspace delete.
  // Then remove the organizer (signups had ON DELETE RESTRICT for organizer_id, but they're gone now).
  await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
  await db.delete(organizers).where(eq(organizers.id, organizerId));
}

const validCreateInput = (title = 'Team potluck') => ({
  title,
  description: 'Bring something tasty',
  tags: ['food'],
  visibility: 'unlisted' as const,
  settings: {},
});

describe('signups service (db)', () => {
  let fx: Fixture;

  beforeAll(async () => {
    fx = await setupWorkspace();
  });

  afterAll(async () => {
    await teardownWorkspace(fx.db, fx.workspaceId, fx.organizerId);
  });

  describe('createSignup', () => {
    it('creates a draft with a slug and an activity row', async () => {
      const r = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput('Bake sale'));
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.status).toBe('draft');
      expect(r.value.slug.length).toBeGreaterThan(0);
      expect(r.value.workspaceId).toBe(fx.workspaceId);
      expect(r.value.organizerId).toBe(fx.organizerId);

      const acts = await fx.db.select().from(activity).where(eq(activity.signupId, r.value.id));
      expect(acts.some((a) => a.eventType === 'signup.created')).toBe(true);
    });

    it('rejects invalid input via Zod', async () => {
      const r = await createSignup(fx.db, fx.actor, fx.workspaceId, { title: 'x' });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('invalid_input');
    });

    // Postgres can't store a NUL, so without the schema's check the insert
    // failed and the caller got a 500.
    it('refuses a NUL character in the title as invalid_input, with no reason', async () => {
      const r = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput('Bake\u0000'));
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error).toMatchObject({ code: 'invalid_input', field: 'title' });
      expect(r.error.details).toBeUndefined();
    });

    it('stores every new signup as unlisted, whether or not the input says so', async () => {
      const sent = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput());
      const { visibility: _, ...withoutVisibility } = validCreateInput();
      const left = await createSignup(fx.db, fx.actor, fx.workspaceId, withoutVisibility);
      expect(sent.ok && sent.value.visibility).toBe('unlisted');
      expect(left.ok && left.value.visibility).toBe('unlisted');
    });

    // Nothing reads visibility, so a value that would claim to protect or list
    // the signup is refused rather than stored.
    it.each(['public', 'password'])(
      'refuses visibility %s and stores nothing',
      async (visibility) => {
        const title = `Visibility ${visibility}`;
        const r = await createSignup(fx.db, fx.actor, fx.workspaceId, {
          ...validCreateInput(title),
          visibility,
        });
        expect(r.ok).toBe(false);
        if (r.ok) return;
        expect(r.error.code).toBe('invalid_input');
        expect(r.error.field).toBe('visibility');
        const rows = await fx.db
          .select({ id: signups.id })
          .from(signups)
          .where(and(eq(signups.workspaceId, fx.workspaceId), eq(signups.title, title)));
        expect(rows).toHaveLength(0);
      },
    );

    it('rejects an actor not in the workspace', async () => {
      const stranger: Actor = {
        kind: 'organizer',
        id: makeId('org'),
        email: 'stranger@example.test',
        workspaceIds: [],
        workspaceRoles: {},
      };
      await expect(
        createSignup(fx.db, stranger, fx.workspaceId, validCreateInput('No way')),
      ).rejects.toThrow(/not a member/);
    });

    it('rejects a viewer in the workspace', async () => {
      const viewerFx = await setupWorkspace('viewer');
      try {
        await expect(
          createSignup(
            viewerFx.db,
            viewerFx.actor,
            viewerFx.workspaceId,
            validCreateInput('Viewer attempt'),
          ),
        ).rejects.toThrow(/cannot modify/);
      } finally {
        await teardownWorkspace(viewerFx.db, viewerFx.workspaceId, viewerFx.organizerId);
      }
    });

    it('applies the default template when no opts.template is supplied', async () => {
      const r = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Default tmpl'),
      );
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      const fields = await listFieldsForSignup(fx.db, await signupRef(fx.db, r.value.id));
      expect(fields).toHaveLength(2);
      const byRef = Object.fromEntries(fields.map((f) => [f.ref, f]));
      expect(byRef.what?.label).toBe('What');
      expect(byRef.what?.fieldType).toBe('text');
      expect(byRef.what?.sortOrder).toBe(0);
      expect(byRef.date?.label).toBe('Date');
      expect(byRef.date?.fieldType).toBe('date');
      expect(byRef.date?.sortOrder).toBe(1);

      const slotRows = await fx.db.select().from(slots).where(eq(slots.signupId, r.value.id));
      expect(slotRows).toHaveLength(1);
      expect(slotRows[0]!.capacity).toBe(1);
      expect(slotRows[0]!.values).toEqual({});
      expect(slotRows[0]!.status).toBe('open');

      const acts = await fx.db.select().from(activity).where(eq(activity.signupId, r.value.id));
      const created = acts.find((a) => a.eventType === 'signup.created');
      expect(created).toBeDefined();
      const payload = created!.payload as Record<string, unknown>;
      expect(payload.templateId).toBe('default');
      expect(payload.fieldsAdded).toBe(2);
      expect(payload.slotsAdded).toBe(1);
      expect('title' in payload).toBe(false);
    });

    it('applies a custom template when supplied', async () => {
      const custom: SignupTemplate = {
        id: 'date-and-item',
        fields: [
          {
            ref: 'date',
            label: 'Date',
            fieldType: 'date',
            sortOrder: 0,
            config: { fieldType: 'date' },
          },
          {
            ref: 'item',
            label: 'Item',
            fieldType: 'text',
            sortOrder: 1,
            config: { fieldType: 'text', maxLength: 200 },
          },
        ],
        slots: [
          { capacity: 2, values: {}, sortOrder: 0 },
          { capacity: 5, values: {}, sortOrder: 1 },
        ],
      };

      const r = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Custom tmpl'),
        { template: custom },
      );
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      const fields = await listFieldsForSignup(fx.db, await signupRef(fx.db, r.value.id));
      expect(fields.map((f) => f.ref)).toEqual(['date', 'item']);

      const slotRows = await fx.db.select().from(slots).where(eq(slots.signupId, r.value.id));
      expect(slotRows).toHaveLength(2);
      const capacities = slotRows.map((s) => s.capacity).sort();
      expect(capacities).toEqual([2, 5]);
    });

    it('stores each template field at its sortOrder, or its position when it has none', async () => {
      const mixed: SignupTemplate = {
        id: 'mixed-sort',
        fields: [
          {
            ref: 'what',
            label: 'What',
            fieldType: 'text',
            config: { fieldType: 'text', maxLength: 200 },
          },
          {
            ref: 'date',
            label: 'Date',
            fieldType: 'date',
            sortOrder: 7,
            config: { fieldType: 'date' },
          },
          {
            ref: 'where',
            label: 'Where',
            fieldType: 'text',
            config: { fieldType: 'text', maxLength: 200 },
          },
        ],
        slots: [],
      };

      const r = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Mixed sort'),
        { template: mixed },
      );
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      const fields = await listFieldsForSignup(fx.db, await signupRef(fx.db, r.value.id));
      expect(fields.map((f) => [f.ref, f.sortOrder])).toEqual([
        ['what', 0],
        ['where', 2],
        ['date', 7],
      ]);
    });

    it('rejects a template with duplicate field refs (no DB writes)', async () => {
      const broken: SignupTemplate = {
        id: 'broken',
        fields: [
          {
            ref: 'date',
            label: 'Date',
            fieldType: 'date',
            sortOrder: 0,
            config: { fieldType: 'date' },
          },
          {
            ref: 'date',
            label: 'Date again',
            fieldType: 'date',
            sortOrder: 1,
            config: { fieldType: 'date' },
          },
        ],
        slots: [{ capacity: 1, values: {}, sortOrder: 0 }],
      };

      const before = await fx.db
        .select({ id: signups.id })
        .from(signups)
        .where(eq(signups.workspaceId, fx.workspaceId));
      const beforeCount = before.length;

      const r = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput('Dup ref'), {
        template: broken,
      });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('invalid_input');
      expect(r.error.message).toMatch(/duplicate field ref/);

      const after = await fx.db
        .select({ id: signups.id })
        .from(signups)
        .where(eq(signups.workspaceId, fx.workspaceId));
      expect(after.length).toBe(beforeCount);
    });

    it('rejects a template whose slot capacity is not a positive integer', async () => {
      const bad: SignupTemplate = {
        id: 'zero-cap',
        fields: [],
        slots: [{ capacity: 0, values: {}, sortOrder: 0 }],
      };
      const r = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput('Zero cap'), {
        template: bad,
      });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('invalid_input');
      expect(r.error.message).toMatch(/invalid slot/);
    });

    it('rejects a template whose slot values reference an unknown field', async () => {
      const bad: SignupTemplate = {
        id: 'unknown-ref',
        fields: [
          {
            ref: 'date',
            label: 'Date',
            fieldType: 'date',
            sortOrder: 0,
            config: { fieldType: 'date' },
          },
        ],
        slots: [{ capacity: 1, values: { nope: 'x' }, sortOrder: 0 }],
      };
      const r = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Unknown ref'),
        { template: bad },
      );
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('invalid_input');
      expect(r.error.message).toMatch(/unknown field ref/);
    });

    it('computes slotAt for template slots when reminderFromFieldRef is set and values include a date', async () => {
      const tmpl: SignupTemplate = {
        id: 'date-with-values',
        fields: [
          {
            ref: 'date',
            label: 'Date',
            fieldType: 'date',
            sortOrder: 0,
            config: { fieldType: 'date' },
          },
        ],
        slots: [{ capacity: 1, values: { date: '2027-01-15' }, sortOrder: 0 }],
      };
      const r = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        { ...validCreateInput('Slot at'), settings: { reminderFromFieldRef: 'date' } },
        { template: tmpl },
      );
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      const slotRows = await fx.db.select().from(slots).where(eq(slots.signupId, r.value.id));
      expect(slotRows).toHaveLength(1);
      expect(slotRows[0]!.slotAt).toEqual(new Date('2027-01-15T12:00:00.000Z'));
    });

    it('rejects a template with an invalid field shape (no DB writes)', async () => {
      const before = await fx.db
        .select({ id: signups.id })
        .from(signups)
        .where(eq(signups.workspaceId, fx.workspaceId));
      const beforeCount = before.length;

      const bad: SignupTemplate = {
        id: 'bad',
        fields: [
          {
            ref: 'NotKebab',
            label: 'X',
            fieldType: 'text',
            sortOrder: 0,
            config: { fieldType: 'text', maxLength: 200 },
          },
        ],
        slots: [],
      };

      const r = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Bad template'),
        { template: bad },
      );
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('invalid_input');

      const after = await fx.db
        .select({ id: signups.id })
        .from(signups)
        .where(eq(signups.workspaceId, fx.workspaceId));
      expect(after.length).toBe(beforeCount);
    });

    it('stores a language that has shipped to participants', async () => {
      const r = await createSignup(fx.db, fx.actor, fx.workspaceId, {
        ...validCreateInput('In English'),
        settings: { locale: 'en' },
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      if (!r.ok) return;
      expect(r.value.settings).toMatchObject({ locale: 'en' });
    });

    it('stores no language when none is sent', async () => {
      const r = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput('No locale'));
      if (!r.ok) throw new Error('setup failed');
      expect(r.value.settings).not.toHaveProperty('locale');
    });

    async function createdPayload(signupId: string) {
      const [row] = await fx.db
        .select({ payload: activity.payload })
        .from(activity)
        .where(and(eq(activity.signupId, signupId), eq(activity.eventType, 'signup.created')));
      return row?.payload as Record<string, unknown>;
    }

    describe('with no language sent, from the organizer', () => {
      it('stores the organizer’s saved language and records its step', async () => {
        ship('participant', ['en', OTHER_LOCALE]);
        const r = await createSignup(
          fx.db,
          fx.actor,
          fx.workspaceId,
          validCreateInput('Saved locale'),
          { organizer: { locale: OTHER_LOCALE } },
        );
        if (!r.ok) throw new Error('setup failed');
        expect(r.value.settings).toMatchObject({ locale: OTHER_LOCALE });
        expect(await createdPayload(r.value.id)).toMatchObject({
          locale: OTHER_LOCALE,
          localeSource: 'setting',
        });
      });

      it('stores the instance’s language when the organizer saved none', async () => {
        ship('participant', ['en', OTHER_LOCALE]);
        instance.defaultLocale = OTHER_LOCALE;
        try {
          const r = await createSignup(
            fx.db,
            fx.actor,
            fx.workspaceId,
            validCreateInput('Instance locale'),
            { organizer: { locale: null } },
          );
          if (!r.ok) throw new Error('setup failed');
          expect(await createdPayload(r.value.id)).toMatchObject({
            locale: OTHER_LOCALE,
            localeSource: 'instance',
          });
        } finally {
          instance.defaultLocale = undefined;
        }
      });

      it('keeps a sent language over the organizer’s, as the caller’s (api)', async () => {
        ship('participant', ['en', OTHER_LOCALE]);
        const r = await createSignup(
          fx.db,
          fx.actor,
          fx.workspaceId,
          { ...validCreateInput('Sent over saved'), settings: { locale: 'en' } },
          { organizer: { locale: OTHER_LOCALE } },
        );
        if (!r.ok) throw new Error('setup failed');
        expect(r.value.settings).toMatchObject({ locale: 'en' });
        expect(await createdPayload(r.value.id)).toMatchObject({
          locale: 'en',
          localeSource: 'api',
        });
      });

      it('stores none while only one language has shipped to participants', async () => {
        shipOnlyEnglish();
        const r = await createSignup(
          fx.db,
          fx.actor,
          fx.workspaceId,
          validCreateInput('One language'),
          { organizer: { locale: OTHER_LOCALE } },
        );
        if (!r.ok) throw new Error('setup failed');
        expect(r.value.settings).not.toHaveProperty('locale');
        const payload = await createdPayload(r.value.id);
        expect(payload).not.toHaveProperty('locale');
        expect(payload).not.toHaveProperty('localeSource');
      });
    });

    it('records a sent language as the caller’s (api)', async () => {
      const r = await createSignup(fx.db, fx.actor, fx.workspaceId, {
        ...validCreateInput('Sent locale'),
        settings: { locale: 'en' },
      });
      if (!r.ok) throw new Error('setup failed');
      expect(await createdPayload(r.value.id)).toMatchObject({ locale: 'en', localeSource: 'api' });
    });

    it('records neither key on signup.created when it stores no language', async () => {
      const r = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Unstored locale'),
      );
      if (!r.ok) throw new Error('setup failed');
      const payload = await createdPayload(r.value.id);
      expect(payload).not.toHaveProperty('locale');
      expect(payload).not.toHaveProperty('localeSource');
    });

    it.each([OTHER_LOCALE, 'xx', 'EN', 'en-GB', '', 'x'.repeat(36), 7])(
      'refuses a sent language that has not shipped to participants: %j',
      async (locale) => {
        shipOnlyEnglish();
        const title = `Locale ${locale || 'empty'}`;
        const r = await createSignup(fx.db, fx.actor, fx.workspaceId, {
          ...validCreateInput(title),
          settings: { locale },
        });
        expect(r.ok).toBe(false);
        if (r.ok) return;
        expect(r.error).toMatchObject({
          code: 'invalid_input',
          field: 'settings.locale',
          received: locale,
        });
        expect(r.error.suggestion).toContain('en');
        const made = await fx.db
          .select({ id: signups.id })
          .from(signups)
          .where(and(eq(signups.workspaceId, fx.workspaceId), eq(signups.title, title)));
        expect(made).toEqual([]);
      },
    );

    describe('names the default template’s columns in the signup’s language', () => {
      afterEach(() => {
        instance.defaultLocale = undefined;
      });

      // A new signup's two columns, as `OTHER_LOCALE`'s catalog names them.
      const defaults = getTranslator(OTHER_LOCALE, 'participant.defaults', {
        onError: (error) => {
          throw error;
        },
      });
      const named: [string, string][] = [
        ['what', defaults('what')],
        ['date', defaults('date')],
      ];

      async function columns(input: unknown): Promise<[string, string][]> {
        const r = await createSignup(fx.db, fx.actor, fx.workspaceId, input);
        if (!r.ok) throw new Error(`setup failed: ${JSON.stringify(r.error)}`);
        const fields = await listFieldsForSignup(fx.db, await signupRef(fx.db, r.value.id));
        return fields.map((f) => [f.ref, f.label]);
      }

      it('in a shipped language sent with it, keeping the refs', async () => {
        ship('participant', ['en', OTHER_LOCALE]);
        const sent = {
          ...validCreateInput('Another language'),
          settings: { locale: OTHER_LOCALE },
        };
        expect(await columns(sent)).toEqual(named);
      });

      it('in the instance’s language when it stores none', async () => {
        ship('participant', ['en', OTHER_LOCALE]);
        instance.defaultLocale = OTHER_LOCALE;
        expect(await columns(validCreateInput('The instance’s language'))).toEqual(named);
        const english = { ...validCreateInput('English here'), settings: { locale: 'en' } };
        expect(await columns(english)).toEqual([
          ['what', 'What'],
          ['date', 'Date'],
        ]);
      });

      it('in English while the instance’s language hasn’t shipped', async () => {
        shipOnlyEnglish();
        instance.defaultLocale = OTHER_LOCALE;
        expect(await columns(validCreateInput('Not yet'))).toEqual([
          ['what', 'What'],
          ['date', 'Date'],
        ]);
      });
    });
  });

  describe('getSignupForOrganizer', () => {
    it('returns the signup with its slots for an authorized actor', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Reading'),
      );
      if (!created.ok) throw new Error('setup failed');

      const r = await getSignupForOrganizer(fx.db, fx.actor, created.value.id);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.id).toBe(created.value.id);
      expect(Array.isArray(r.value.slots)).toBe(true);
    });

    it('returns not_found for a missing id', async () => {
      const r = await getSignupForOrganizer(fx.db, fx.actor, makeId('sig'));
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('not_found');
    });

    it('rejects access from a different workspace', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Private'),
      );
      if (!created.ok) throw new Error('setup failed');

      const otherFx = await setupWorkspace();
      try {
        await expect(
          getSignupForOrganizer(otherFx.db, otherFx.actor, created.value.id),
        ).rejects.toThrow(/not a member/);
      } finally {
        await teardownWorkspace(otherFx.db, otherFx.workspaceId, otherFx.organizerId);
      }
    });
  });

  describe('listActivity', () => {
    it('lists the signup activity, newest first, up to the limit', async () => {
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput('Log'));
      if (!created.ok) throw new Error('setup failed');
      const pub = await publishSignup(fx.db, fx.actor, created.value.id);
      if (!pub.ok) throw new Error('setup failed');

      const all = await listActivity(fx.db, fx.actor, created.value.id, 100);
      expect(all.ok).toBe(true);
      if (!all.ok) return;
      expect(all.value.map((a) => a.eventType)).toEqual(['signup.published', 'signup.created']);

      const one = await listActivity(fx.db, fx.actor, created.value.id, 1);
      expect(one.ok && one.value.map((a) => a.eventType)).toEqual(['signup.published']);
    });

    it('returns not_found for a deleted signup', async () => {
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput('Gone'));
      if (!created.ok) throw new Error('setup failed');
      const gone = await deleteSignup(fx.db, fx.actor, created.value.id);
      if (!gone.ok) throw new Error('setup failed');

      const r = await listActivity(fx.db, fx.actor, created.value.id, 100);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('not_found');
    });

    it('refuses an organizer from another workspace', async () => {
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput('Mine'));
      if (!created.ok) throw new Error('setup failed');

      const otherFx = await setupWorkspace();
      try {
        await expect(
          listActivity(otherFx.db, otherFx.actor, created.value.id, 100),
        ).rejects.toMatchObject({ serviceError: { code: 'forbidden' } });
      } finally {
        await teardownWorkspace(otherFx.db, otherFx.workspaceId, otherFx.organizerId);
      }
    });
  });

  describe('getResponsesForOrganizer', () => {
    it('returns the signup, its fields and slots, and no sign-ups yet', async () => {
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput('Rsvp'));
      if (!created.ok) throw new Error('setup failed');

      const r = await getResponsesForOrganizer(fx.db, fx.actor, created.value.id);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.signup.id).toBe(created.value.id);
      expect(r.value.fields.length).toBeGreaterThan(0);
      expect(r.value.slots.length).toBeGreaterThan(0);
      expect(r.value.commitments).toEqual([]);
      expect(r.value.ended.size).toBe(0);
    });

    it('returns not_found for a deleted signup', async () => {
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput('Gone'));
      if (!created.ok) throw new Error('setup failed');
      const gone = await deleteSignup(fx.db, fx.actor, created.value.id);
      if (!gone.ok) throw new Error('setup failed');

      const r = await getResponsesForOrganizer(fx.db, fx.actor, created.value.id);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('not_found');
    });

    it('refuses an organizer from another workspace', async () => {
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput('Mine'));
      if (!created.ok) throw new Error('setup failed');

      const otherFx = await setupWorkspace();
      try {
        await expect(
          getResponsesForOrganizer(otherFx.db, otherFx.actor, created.value.id),
        ).rejects.toMatchObject({ serviceError: { code: 'forbidden' } });
      } finally {
        await teardownWorkspace(otherFx.db, otherFx.workspaceId, otherFx.organizerId);
      }
    });
  });

  describe('getSignupRowForOrganizer', () => {
    it('returns the row for an authorized actor', async () => {
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput('Row'));
      if (!created.ok) throw new Error('setup failed');

      const r = await getSignupRowForOrganizer(fx.db, fx.actor, created.value.id);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.id).toBe(created.value.id);
    });

    it('returns not_found once soft-deleted, so the routes hanging off it stop serving', async () => {
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput('Gone'));
      if (!created.ok) throw new Error('setup failed');
      await fx.db
        .update(signups)
        .set({ deletedAt: new Date() })
        .where(eq(signups.id, created.value.id));

      const r = await getSignupRowForOrganizer(fx.db, fx.actor, created.value.id);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('not_found');
    });

    it('rejects access from a different workspace', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Theirs'),
      );
      if (!created.ok) throw new Error('setup failed');

      const otherFx = await setupWorkspace();
      try {
        await expect(
          getSignupRowForOrganizer(otherFx.db, otherFx.actor, created.value.id),
        ).rejects.toThrow(/not a member/);
      } finally {
        await teardownWorkspace(otherFx.db, otherFx.workspaceId, otherFx.organizerId);
      }
    });
  });

  describe('listSignupsForWorkspace', () => {
    it('returns workspace signups newest-first and supports status filter', async () => {
      const listFx = await setupWorkspace();
      try {
        const a = await createSignup(
          listFx.db,
          listFx.actor,
          listFx.workspaceId,
          validCreateInput('Alpha'),
        );
        const b = await createSignup(
          listFx.db,
          listFx.actor,
          listFx.workspaceId,
          validCreateInput('Beta'),
        );
        if (!a.ok || !b.ok) throw new Error('setup failed');

        const all = await listSignupsForWorkspace(listFx.db, listFx.actor, listFx.workspaceId);
        expect(all.ok).toBe(true);
        if (!all.ok) return;
        const ids = all.value.map((r) => r.id);
        expect(ids).toContain(a.value.id);
        expect(ids).toContain(b.value.id);
        // Newer (b) is created last; createdAt is server-generated and may share a millisecond,
        // but `desc(createdAt)` should at least keep b on or before a.
        const bIdx = ids.indexOf(b.value.id);
        const aIdx = ids.indexOf(a.value.id);
        expect(bIdx).toBeLessThanOrEqual(aIdx);

        const drafts = await listSignupsForWorkspace(listFx.db, listFx.actor, listFx.workspaceId, {
          status: 'draft',
        });
        expect(drafts.ok).toBe(true);
        if (!drafts.ok) return;
        expect(drafts.value.every((r) => r.status === 'draft')).toBe(true);

        const open = await listSignupsForWorkspace(listFx.db, listFx.actor, listFx.workspaceId, {
          status: 'open',
        });
        expect(open.ok).toBe(true);
        if (!open.ok) return;
        expect(open.value.length).toBe(0);
      } finally {
        await teardownWorkspace(listFx.db, listFx.workspaceId, listFx.organizerId);
      }
    });
  });

  describe('listSignupSummariesForWorkspace', () => {
    it('lists the same signups as listSignupsForWorkspace, reading only the summary columns', async () => {
      const listFx = await setupWorkspace();
      try {
        const a = await createSignup(
          listFx.db,
          listFx.actor,
          listFx.workspaceId,
          validCreateInput('Alpha'),
        );
        const b = await createSignup(
          listFx.db,
          listFx.actor,
          listFx.workspaceId,
          validCreateInput('Beta'),
        );
        const gone = await createSignup(
          listFx.db,
          listFx.actor,
          listFx.workspaceId,
          validCreateInput('Gone'),
        );
        if (!a.ok || !b.ok || !gone.ok) throw new Error('setup failed');
        if (!(await publishSignup(listFx.db, listFx.actor, b.value.id)).ok)
          throw new Error('publish failed');
        if (!(await deleteSignup(listFx.db, listFx.actor, gone.value.id)).ok)
          throw new Error('delete failed');
        for (const filter of [{}, { status: 'draft' as const }, { status: 'open' as const }]) {
          const full = await listSignupsForWorkspace(
            listFx.db,
            listFx.actor,
            listFx.workspaceId,
            filter,
          );
          const summaries = await listSignupSummariesForWorkspace(
            listFx.db,
            listFx.actor,
            listFx.workspaceId,
            filter,
          );
          if (!full.ok || !summaries.ok) throw new Error('list failed');
          expect(summaries.value).toEqual(
            full.value.map((r) => ({
              id: r.id,
              slug: r.slug,
              title: r.title,
              status: r.status,
              closesAt: r.closesAt,
              createdAt: r.createdAt,
              updatedAt: r.updatedAt,
            })),
          );
        }

        const all = await listSignupSummariesForWorkspace(
          listFx.db,
          listFx.actor,
          listFx.workspaceId,
        );
        if (!all.ok) throw new Error('list failed');
        expect(all.value.map((r) => r.id).sort()).toEqual([a.value.id, b.value.id].sort());
        for (const row of all.value) {
          expect(Object.keys(row).sort()).toEqual([
            'closesAt',
            'createdAt',
            'id',
            'slug',
            'status',
            'title',
            'updatedAt',
          ]);
        }
      } finally {
        await teardownWorkspace(listFx.db, listFx.workspaceId, listFx.organizerId);
      }
    });

    it('refuses a workspace the actor is not a member of', async () => {
      await expect(listSignupSummariesForWorkspace(fx.db, fx.actor, makeId('ws'))).rejects.toThrow(
        /not a member/,
      );
    });
  });

  describe('listSignupSummaryPageForWorkspace and countSignupsForWorkspace', () => {
    type PageFx = Awaited<ReturnType<typeof setupWorkspace>>;
    // Plain rows: createSignup would also add fields and slots to each, which
    // a list never reads.
    async function insertPlain(pageFx: PageFx, n: number, createdAt: (i: number) => Date) {
      const rows = Array.from({ length: n }, (_, i) => ({
        id: makeId('sig'),
        workspaceId: pageFx.workspaceId,
        organizerId: pageFx.organizerId,
        slug: `page-${pageFx.workspaceId.slice(-8).toLowerCase()}-${i}`,
        title: `Signup ${i}`,
        status: i === 0 ? ('archived' as const) : ('draft' as const),
        createdAt: createdAt(i),
      }));
      await pageFx.db.insert(signups).values(rows);
      return rows;
    }

    it('pages past the list limit, counting every live signup', async () => {
      const pageFx = await setupWorkspace();
      try {
        const total = WORKSPACE_LIST_LIMIT + 1;
        const base = Date.UTC(2030, 0, 1);
        await insertPlain(pageFx, total, (i) => new Date(base + i * 1000));
        const gone = await createSignup(
          pageFx.db,
          pageFx.actor,
          pageFx.workspaceId,
          validCreateInput('Gone'),
        );
        if (!gone.ok) throw new Error('setup failed');
        if (!(await deleteSignup(pageFx.db, pageFx.actor, gone.value.id)).ok)
          throw new Error('delete failed');

        const count = await countSignupsForWorkspace(pageFx.db, pageFx.actor, pageFx.workspaceId);
        if (!count.ok) throw new Error('count failed');
        expect(count.value).toBe(total);

        const first = await listSignupSummaryPageForWorkspace(
          pageFx.db,
          pageFx.actor,
          pageFx.workspaceId,
        );
        if (!first.ok) throw new Error('list failed');
        expect(first.value.rows).toHaveLength(WORKSPACE_LIST_LIMIT);
        expect(first.value.rows[0]?.title).toBe(`Signup ${total - 1}`);
        expect(first.value.rows.map((r) => r.title)).not.toContain('Signup 0');
        expect(first.value.nextBefore).toBe(first.value.rows.at(-1)?.id);
        expect(first.value.offset).toBe(0);
        expect(first.value.prevAfter).toBeNull();

        const second = await listSignupSummaryPageForWorkspace(
          pageFx.db,
          pageFx.actor,
          pageFx.workspaceId,
          { before: first.value.nextBefore ?? undefined },
        );
        if (!second.ok) throw new Error('list failed');
        // The oldest, archived one, which the first page left off.
        expect(second.value.rows.map((r) => r.title)).toEqual(['Signup 0']);
        expect(second.value.nextBefore).toBeNull();
        expect(second.value.offset).toBe(WORKSPACE_LIST_LIMIT);
        expect(second.value.prevAfter).toBe(second.value.rows[0]?.id);

        // Newer, from the second page, is the first page again.
        const back = await listSignupSummaryPageForWorkspace(
          pageFx.db,
          pageFx.actor,
          pageFx.workspaceId,
          { after: second.value.prevAfter ?? undefined },
        );
        if (!back.ok) throw new Error('list failed');
        expect(back.value).toEqual(first.value);
      } finally {
        await teardownWorkspace(pageFx.db, pageFx.workspaceId, pageFx.organizerId);
      }
    });

    it("reads each signup's stored language, and none where it has none", async () => {
      const pageFx = await setupWorkspace();
      try {
        const base = Date.UTC(2030, 0, 1);
        const [plain, translated] = await insertPlain(pageFx, 2, (i) => new Date(base + i * 1000));
        if (!plain || !translated) throw new Error('setup failed');
        // Written straight into the row, as the Settings tab stores it, so
        // it's the same whichever languages have shipped.
        await pageFx.db
          .update(signups)
          .set({ settings: { locale: OTHER_LOCALE } })
          .where(eq(signups.id, translated.id));

        const page = await listSignupSummaryPageForWorkspace(
          pageFx.db,
          pageFx.actor,
          pageFx.workspaceId,
        );
        if (!page.ok) throw new Error('list failed');
        const localeOf = (id: string) => page.value.rows.find((r) => r.id === id)?.locale;
        expect(localeOf(translated.id)).toBe(OTHER_LOCALE);
        expect(localeOf(plain.id)).toBeNull();
      } finally {
        await teardownWorkspace(pageFx.db, pageFx.workspaceId, pageFx.organizerId);
      }
    });

    it('shows each signup once when several share a created_at across the page boundary', async () => {
      const pageFx = await setupWorkspace();
      try {
        const total = WORKSPACE_LIST_LIMIT + 5;
        const base = Date.UTC(2030, 0, 1);
        // The ten around the boundary share one created_at.
        const rows = await insertPlain(pageFx, total, (i) =>
          i < 10 ? new Date(base) : new Date(base + i * 1000),
        );
        const first = await listSignupSummaryPageForWorkspace(
          pageFx.db,
          pageFx.actor,
          pageFx.workspaceId,
        );
        if (!first.ok || !first.value.nextBefore) throw new Error('list failed');
        const second = await listSignupSummaryPageForWorkspace(
          pageFx.db,
          pageFx.actor,
          pageFx.workspaceId,
          { before: first.value.nextBefore },
        );
        if (!second.ok) throw new Error('list failed');
        expect(second.value.rows).toHaveLength(5);
        expect(second.value.nextBefore).toBeNull();
        const seen = [...first.value.rows, ...second.value.rows].map((r) => r.id);
        expect(new Set(seen).size).toBe(total);
        expect([...seen].sort()).toEqual(rows.map((r) => r.id).sort());
      } finally {
        await teardownWorkspace(pageFx.db, pageFx.workspaceId, pageFx.organizerId);
      }
    });

    it('keeps rows created within the same millisecond apart', async () => {
      const pageFx = await setupWorkspace();
      try {
        // created_at keeps microseconds; a cursor carried as a JavaScript Date
        // would round them away and skip rows. These all fall in one
        // millisecond, a microsecond apart.
        const total = WORKSPACE_LIST_LIMIT + 3;
        const prefix = makeId('sig');
        await pageFx.db.execute(sql`
          insert into signups (id, workspace_id, organizer_id, slug, title, status, created_at)
          select ${prefix} || n, ${pageFx.workspaceId}, ${pageFx.organizerId},
                 lower(${prefix}) || '-' || n, 'Signup ' || n, 'draft',
                 '2030-01-01T00:00:00Z'::timestamptz + n * interval '1 microsecond'
          from generate_series(1, ${total}::int) as n
        `);
        const first = await listSignupSummaryPageForWorkspace(
          pageFx.db,
          pageFx.actor,
          pageFx.workspaceId,
        );
        if (!first.ok || !first.value.nextBefore) throw new Error('list failed');
        const second = await listSignupSummaryPageForWorkspace(
          pageFx.db,
          pageFx.actor,
          pageFx.workspaceId,
          { before: first.value.nextBefore },
        );
        if (!second.ok) throw new Error('list failed');
        const seen = [...first.value.rows, ...second.value.rows].map((r) => r.id);
        expect(seen).toHaveLength(total);
        expect(new Set(seen).size).toBe(total);
      } finally {
        await teardownWorkspace(pageFx.db, pageFx.workspaceId, pageFx.organizerId);
      }
    });

    it('walks three pages older and back newer, knowing where each sits', async () => {
      const pageFx = await setupWorkspace();
      try {
        const total = WORKSPACE_LIST_LIMIT * 2 + 5;
        const base = Date.UTC(2030, 0, 1);
        // A run sharing one created_at straddles the second page's far edge.
        await insertPlain(pageFx, total, (i) =>
          i < 10 ? new Date(base) : new Date(base + i * 1000),
        );
        const list = (opts: { before?: string; after?: string } = {}) =>
          listSignupSummaryPageForWorkspace(pageFx.db, pageFx.actor, pageFx.workspaceId, opts);

        const p1 = await list();
        if (!p1.ok || !p1.value.nextBefore) throw new Error('list failed');
        const p2 = await list({ before: p1.value.nextBefore });
        if (!p2.ok || !p2.value.nextBefore) throw new Error('list failed');
        const p3 = await list({ before: p2.value.nextBefore });
        if (!p3.ok) throw new Error('list failed');

        expect([p1, p2, p3].map((p) => p.value.offset)).toEqual([
          0,
          WORKSPACE_LIST_LIMIT,
          WORKSPACE_LIST_LIMIT * 2,
        ]);
        expect(p3.value.rows).toHaveLength(5);
        expect(p3.value.nextBefore).toBeNull();
        const seen = [p1, p2, p3].flatMap((p) => p.value.rows.map((r) => r.id));
        expect(new Set(seen).size).toBe(total);

        // Newer from the third page is the second page, row for row.
        const back = await list({ after: p3.value.prevAfter ?? undefined });
        if (!back.ok) throw new Error('list failed');
        expect(back.value).toEqual(p2.value);
      } finally {
        await teardownWorkspace(pageFx.db, pageFx.workspaceId, pageFx.organizerId);
      }
    });

    it.each(['before', 'after'] as const)(
      'finds nothing for %s naming no signup in the workspace',
      async (direction) => {
        const page = await listSignupSummaryPageForWorkspace(fx.db, fx.actor, fx.workspaceId, {
          [direction]: makeId('sig'),
        });
        if (!page.ok) throw new Error('list failed');
        expect(page.value).toEqual({ rows: [], offset: 0, nextBefore: null, prevAfter: null });
      },
    );

    it('refuses a workspace the actor is not a member of', async () => {
      await expect(
        listSignupSummaryPageForWorkspace(fx.db, fx.actor, makeId('ws')),
      ).rejects.toThrow(/not a member/);
      await expect(countSignupsForWorkspace(fx.db, fx.actor, makeId('ws'))).rejects.toThrow(
        /not a member/,
      );
    });
  });

  describe('updateSignup', () => {
    it('leaves the description and tags alone when only the title changes', async () => {
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, {
        ...validCreateInput('Before'),
        description: 'Bring a plate.',
        tags: ['school'],
      });
      if (!created.ok) throw new Error('setup failed');

      const r = await updateSignup(fx.db, fx.actor, created.value.id, { title: 'After' });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.description).toBe('Bring a plate.');
      expect(r.value.tags).toEqual(['school']);
    });

    it('updates fields and records signup.updated', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Before'),
      );
      if (!created.ok) throw new Error('setup failed');

      const r = await updateSignup(fx.db, fx.actor, created.value.id, {
        title: 'After',
        description: 'New description',
      });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.title).toBe('After');
      expect(r.value.description).toBe('New description');

      const acts = await fx.db
        .select()
        .from(activity)
        .where(eq(activity.signupId, created.value.id));
      expect(acts.some((a) => a.eventType === 'signup.updated')).toBe(true);
    });

    it('refuses a NUL character in the description as invalid_input', async () => {
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput('NUL'));
      if (!created.ok) throw new Error('setup failed');
      const r = await updateSignup(fx.db, fx.actor, created.value.id, { description: 'hi\u0000' });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error).toMatchObject({ code: 'invalid_input', field: 'description' });
    });

    // The API and the MCP tools send the description as given; the Build tab
    // trims before it sends.
    it('saves a description of only spaces as none, on create and on update', async () => {
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, {
        ...validCreateInput('Blank description'),
        description: '   ',
      });
      if (!created.ok) throw new Error('setup failed');
      expect(created.value.description).toBe('');

      const r = await updateSignup(fx.db, fx.actor, created.value.id, { description: ' \n ' });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.description).toBe('');
      const [row] = await fx.db
        .select({ description: signups.description })
        .from(signups)
        .where(eq(signups.id, created.value.id));
      expect(row?.description).toBe('');
    });

    describe("a draft's web address follows its title", () => {
      const base = (slug: string) => slug.replace(/-[0-9a-z]{5}$/, '');

      it('gives a renamed draft a slug from the new title, which the public page finds once published', async () => {
        const created = await createSignup(
          fx.db,
          fx.actor,
          fx.workspaceId,
          validCreateInput('Bake sail'),
        );
        if (!created.ok) throw new Error('setup failed');
        expect(base(created.value.slug)).toBe('bake-sail');

        const r = await updateSignup(fx.db, fx.actor, created.value.id, { title: 'Bake sale' });
        if (!r.ok) throw new Error(JSON.stringify(r.error));
        expect(base(r.value.slug)).toBe('bake-sale');
        expect(r.value.slug).toMatch(/^bake-sale-[0-9a-z]{5}$/);

        const acts = await fx.db
          .select()
          .from(activity)
          .where(
            and(eq(activity.signupId, created.value.id), eq(activity.eventType, 'signup.updated')),
          );
        expect(acts.at(-1)?.payload).toMatchObject({
          changed: expect.arrayContaining(['title', 'slug']),
        });

        if (!(await publishSignup(fx.db, fx.actor, created.value.id)).ok)
          throw new Error('publish failed');
        const pub = await getPublicSignup(fx.db, r.value.slug);
        expect(pub.ok).toBe(true);
        const old = await getPublicSignup(fx.db, created.value.slug);
        expect(old.ok).toBe(false);
      });

      it('keeps the slug when only case or punctuation changes', async () => {
        const created = await createSignup(
          fx.db,
          fx.actor,
          fx.workspaceId,
          validCreateInput('Bake sale'),
        );
        if (!created.ok) throw new Error('setup failed');
        const r = await updateSignup(fx.db, fx.actor, created.value.id, { title: 'BAKE SALE!' });
        if (!r.ok) throw new Error(JSON.stringify(r.error));
        expect(r.value.slug).toBe(created.value.slug);

        const acts = await fx.db
          .select()
          .from(activity)
          .where(
            and(eq(activity.signupId, created.value.id), eq(activity.eventType, 'signup.updated')),
          );
        expect(acts.at(-1)?.payload).toEqual({ changed: ['title'] });
      });

      it('keeps the slug on an update that leaves the title alone', async () => {
        const created = await createSignup(
          fx.db,
          fx.actor,
          fx.workspaceId,
          validCreateInput('Bake sale'),
        );
        if (!created.ok) throw new Error('setup failed');
        const r = await updateSignup(fx.db, fx.actor, created.value.id, {
          description: 'Bring a plate.',
        });
        if (!r.ok) throw new Error(JSON.stringify(r.error));
        expect(r.value.slug).toBe(created.value.slug);
      });

      it('keeps the slug of an open, closed or archived signup', async () => {
        const created = await createSignup(
          fx.db,
          fx.actor,
          fx.workspaceId,
          validCreateInput('Car wash'),
        );
        if (!created.ok) throw new Error('setup failed');
        const id = created.value.id;
        const slug = created.value.slug;
        if (!(await publishSignup(fx.db, fx.actor, id)).ok) throw new Error('publish failed');

        const renamed = async (title: string) => {
          const r = await updateSignup(fx.db, fx.actor, id, { title });
          if (!r.ok) throw new Error(JSON.stringify(r.error));
          return r.value;
        };
        expect((await renamed('Open rename')).slug).toBe(slug);
        if (!(await closeSignup(fx.db, fx.actor, id)).ok) throw new Error('close failed');
        expect((await renamed('Closed rename')).slug).toBe(slug);
        if (!(await archiveSignup(fx.db, fx.actor, id)).ok) throw new Error('archive failed');
        expect((await renamed('Archived rename')).slug).toBe(slug);
      });
    });

    it('refuses a visibility change, which nothing reads', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Before'),
      );
      if (!created.ok) throw new Error('setup failed');

      const r = await updateSignup(fx.db, fx.actor, created.value.id, { visibility: 'password' });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error).toMatchObject({ code: 'invalid_input', field: 'visibility' });
      const [stored] = await fx.db.select().from(signups).where(eq(signups.id, created.value.id));
      expect(stored?.visibility).toBe('unlisted');
    });

    it('returns not_found for a missing signup', async () => {
      const r = await updateSignup(fx.db, fx.actor, makeId('sig'), { title: 'No' });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('not_found');
    });

    it('anchors a new signup on its template date field', async () => {
      // The default template has one date field, `date`. Nothing else in settings
      // is touched.
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Anchor'),
      );
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      const s = created.value.settings as {
        reminderFromFieldRef?: string;
        sendReminders?: boolean;
      };
      expect(s.reminderFromFieldRef).toBe('date');
      expect(s.sendReminders).toBe(true);
    });

    it('rejects a creation whose reminderFromFieldRef is not one of the template date fields', async () => {
      const r = await createSignup(fx.db, fx.actor, fx.workspaceId, {
        ...validCreateInput('Bad anchor'),
        settings: { reminderFromFieldRef: 'what' },
      });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('invalid_input');
    });

    it('refuses a creation whose groupByFieldRefs names no template field (#516)', async () => {
      const r = await createSignup(fx.db, fx.actor, fx.workspaceId, {
        ...validCreateInput('Bad group'),
        settings: { groupByFieldRefs: ['ghost'] },
      });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('invalid_input');
      expect(r.error.field).toBe('settings.groupByFieldRefs');
    });

    it('keeps reminderFromFieldRef when a settings update omits it', async () => {
      // The anchor must keep naming a date field for as long as the signup has
      // one, so omitting it cannot clear it.
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Reminder'),
      );
      if (!created.ok) throw new Error('setup failed');

      const updated = await updateSignup(fx.db, fx.actor, created.value.id, {
        settings: { sendReminders: false },
      });
      expect(updated.ok).toBe(true);
      if (!updated.ok) return;
      const s = updated.value.settings as {
        reminderFromFieldRef?: string;
        sendReminders?: boolean;
      };
      expect(s.reminderFromFieldRef).toBe('date');
      expect(s.sendReminders).toBe(false);
    });

    it('leaves every setting a save does not send as it was (#314)', async () => {
      // An assistant turns reminders off; then a Build tab opened before that
      // saves "Group slots by". Its save names only the key it changed, and
      // must not bring reminders back on or reset anything else.
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, {
        ...validCreateInput('Sparse save'),
        settings: { lockoutHoursBeforeSlot: 6, maxSpotsPerParticipant: 2 },
      });
      if (!created.ok) throw new Error('setup failed');
      const off = await updateSignup(fx.db, fx.actor, created.value.id, {
        settings: { sendReminders: false },
      });
      if (!off.ok) throw new Error('reminders off failed');

      const grouped = await updateSignup(fx.db, fx.actor, created.value.id, {
        settings: { groupByFieldRefs: ['date'] },
      });
      expect(grouped.ok, JSON.stringify(grouped)).toBe(true);
      if (!grouped.ok) return;
      expect(grouped.value.settings).toMatchObject({
        groupByFieldRefs: ['date'],
        sendReminders: false,
      });
      const turnedOn = await updateSignup(fx.db, fx.actor, created.value.id, {
        settings: { sendReminders: true, reminderFromFieldRef: 'date' },
      });
      expect(turnedOn.ok, JSON.stringify(turnedOn)).toBe(true);

      const [row] = await fx.db.select().from(signups).where(eq(signups.id, created.value.id));
      expect(row?.settings).toEqual({
        ...(created.value.settings as Record<string, unknown>),
        groupByFieldRefs: ['date'],
        sendReminders: true,
      });
      expect(row?.settings).toMatchObject({
        lockoutHoursBeforeSlot: 6,
        maxSpotsPerParticipant: 2,
      });
    });

    it('clears a setting sent as null, and refills a defaulted one', async () => {
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, {
        ...validCreateInput('Null clears'),
        settings: { lockoutHoursBeforeSlot: 6, maxSpotsPerParticipant: 2 },
      });
      if (!created.ok) throw new Error('setup failed');

      const r = await updateSignup(fx.db, fx.actor, created.value.id, {
        settings: { maxSpotsPerParticipant: null, lockoutHoursBeforeSlot: null },
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      if (!r.ok) return;
      expect(r.value.settings).not.toHaveProperty('maxSpotsPerParticipant');
      expect(r.value.settings).toMatchObject({
        lockoutHoursBeforeSlot: 0,
        reminderFromFieldRef: 'date',
      });
    });

    it('keeps the anchor when a settings update sends it as null', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Null anchor'),
      );
      if (!created.ok) throw new Error('setup failed');

      const r = await updateSignup(fx.db, fx.actor, created.value.id, {
        settings: { reminderFromFieldRef: null },
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      if (!r.ok) return;
      expect(r.value.settings).toMatchObject({ reminderFromFieldRef: 'date' });
    });

    it('does not lose a key when two sparse settings updates run at once', async () => {
      // Each call merges over the row it locks, so the second sees the first
      // one's key. Merging from a snapshot read before the transaction let the
      // later write drop the earlier key.
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Concurrent'),
      );
      if (!created.ok) throw new Error('setup failed');

      const [a, b] = await Promise.all([
        updateSignup(fx.db, fx.actor, created.value.id, { settings: { sendReminders: false } }),
        updateSignup(fx.db, fx.actor, created.value.id, {
          settings: { groupByFieldRefs: ['date'] },
        }),
      ]);
      expect(a.ok && b.ok).toBe(true);

      const after = await getSignupForOrganizer(fx.db, fx.actor, created.value.id);
      if (!after.ok) throw new Error('read back failed');
      const s = after.value.settings as {
        sendReminders?: boolean;
        groupByFieldRefs?: string[];
        reminderFromFieldRef?: string;
      };
      expect(s.sendReminders).toBe(false);
      expect(s.groupByFieldRefs).toEqual(['date']);
      expect(s.reminderFromFieldRef).toBe('date');
    });

    it('refuses a reminderFromFieldRef that names anything but a date field', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Bad ref'),
      );
      if (!created.ok) throw new Error('setup failed');

      for (const bad of ['what', 'nope']) {
        const r = await updateSignup(fx.db, fx.actor, created.value.id, {
          settings: { reminderFromFieldRef: bad },
        });
        expect(r.ok).toBe(false);
        if (r.ok) continue;
        expect(r.error.code).toBe('invalid_input');
      }
    });

    it('refuses a groupByFieldRefs entry that names no field (#516)', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Bad group ref'),
      );
      if (!created.ok) throw new Error('setup failed');

      const r = await updateSignup(fx.db, fx.actor, created.value.id, {
        settings: { groupByFieldRefs: ['nope'] },
      });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('invalid_input');
      expect(r.error.field).toBe('settings.groupByFieldRefs');
      const [row] = await fx.db.select().from(signups).where(eq(signups.id, created.value.id));
      expect(row?.settings).toEqual(created.value.settings);
    });

    it('saves an unrelated setting on a row that already holds a stale group-by ref', async () => {
      // Rows saved before #516 can hold a ref that names no field. Only a save
      // that sends groupByFieldRefs is checked, so they stay editable.
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Stale group ref'),
      );
      if (!created.ok) throw new Error('setup failed');
      await fx.db
        .update(signups)
        .set({
          settings: {
            ...(created.value.settings as Record<string, unknown>),
            groupByFieldRefs: ['gone'],
          },
        })
        .where(eq(signups.id, created.value.id));

      const r = await updateSignup(fx.db, fx.actor, created.value.id, {
        settings: { sendReminders: false },
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      if (!r.ok) return;
      expect(r.value.settings).toMatchObject({ sendReminders: false, groupByFieldRefs: ['gone'] });
    });

    it('sets a language that has shipped to participants, and clears it with null', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Set locale'),
      );
      if (!created.ok) throw new Error('setup failed');

      const set = await updateSignup(fx.db, fx.actor, created.value.id, {
        settings: { locale: 'en' },
      });
      expect(set.ok, JSON.stringify(set)).toBe(true);
      if (!set.ok) return;
      expect(set.value.settings).toMatchObject({ locale: 'en' });

      const cleared = await updateSignup(fx.db, fx.actor, created.value.id, {
        settings: { locale: null },
      });
      expect(cleared.ok, JSON.stringify(cleared)).toBe(true);
      if (!cleared.ok) return;
      expect(cleared.value.settings).not.toHaveProperty('locale');
    });

    it('refuses a sent language that has not shipped to participants', async () => {
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, {
        ...validCreateInput('Bad locale'),
        settings: { locale: 'en' },
      });
      if (!created.ok) throw new Error('setup failed');

      const r = await updateSignup(fx.db, fx.actor, created.value.id, {
        settings: { sendReminders: false, locale: 'xx' },
      });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error).toMatchObject({
        code: 'invalid_input',
        field: 'settings.locale',
        received: 'xx',
      });
      const [row] = await fx.db.select().from(signups).where(eq(signups.id, created.value.id));
      expect(row?.settings).toEqual(created.value.settings);
    });

    // The e2e run's server shows each seeded signup in its language, from a
    // row the seed writes directly. Its flag must not let anyone store one.
    it('refuses a language that has not shipped on the e2e run’s server too', async () => {
      shipOnlyEnglish();
      vi.stubEnv('E2E_UNSHIPPED_LOCALES', OTHER_LOCALE);
      try {
        const sent = await createSignup(fx.db, fx.actor, fx.workspaceId, {
          ...validCreateInput('E2E locale'),
          settings: { locale: OTHER_LOCALE },
        });
        expect(sent.ok).toBe(false);
        const created = await createSignup(
          fx.db,
          fx.actor,
          fx.workspaceId,
          validCreateInput('E2E locale later'),
        );
        if (!created.ok) throw new Error('setup failed');
        const r = await updateSignup(fx.db, fx.actor, created.value.id, {
          settings: { locale: OTHER_LOCALE },
        });
        expect(r.ok).toBe(false);
        if (r.ok) return;
        expect(r.error).toMatchObject({ code: 'invalid_input', field: 'settings.locale' });
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('saves an unrelated change on a row whose stored language has left the list', async () => {
      // updateSignup merges the stored settings under the patch before it
      // parses, so only a language the caller sent may be checked: otherwise
      // every save would fail on a signup whose language stopped shipping.
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Stale locale'),
      );
      if (!created.ok) throw new Error('setup failed');
      await fx.db
        .update(signups)
        .set({ settings: { ...created.value.settings, locale: 'xx' } })
        .where(eq(signups.id, created.value.id));

      const settingsSave = await updateSignup(fx.db, fx.actor, created.value.id, {
        settings: { sendReminders: false },
      });
      expect(settingsSave.ok, JSON.stringify(settingsSave)).toBe(true);
      if (!settingsSave.ok) return;
      expect(settingsSave.value.settings).toMatchObject({ sendReminders: false, locale: 'xx' });

      const titleSave = await updateSignup(fx.db, fx.actor, created.value.id, {
        title: 'Stale locale, renamed',
      });
      expect(titleSave.ok, JSON.stringify(titleSave)).toBe(true);
      if (!titleSave.ok) return;
      expect(titleSave.value.settings).toMatchObject({ locale: 'xx' });
    });

    it('keeps a stored language too long to be one from breaking the row', async () => {
      // Only a write straight to the database can store one, since the
      // services refuse it when sent. It reads as no language, so the rest of
      // the settings still count and an unrelated save goes through.
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, {
        ...validCreateInput('Long locale'),
        settings: { requireEmail: false },
      });
      if (!created.ok) throw new Error('setup failed');
      const tooLong = 'x'.repeat(36);
      await fx.db
        .update(signups)
        .set({ settings: { ...created.value.settings, locale: tooLong } })
        .where(eq(signups.id, created.value.id));
      const [stored] = await fx.db.select().from(signups).where(eq(signups.id, created.value.id));
      expect(requiresEmail(stored?.settings)).toBe(false);

      const settingsSave = await updateSignup(fx.db, fx.actor, created.value.id, {
        settings: { sendReminders: false },
      });
      expect(settingsSave.ok, JSON.stringify(settingsSave)).toBe(true);
      if (!settingsSave.ok) return;
      expect(settingsSave.value.settings).toMatchObject({
        requireEmail: false,
        sendReminders: false,
      });
      expect(settingsSave.value.settings).not.toHaveProperty('locale');

      const sent = await updateSignup(fx.db, fx.actor, created.value.id, {
        settings: { locale: tooLong },
      });
      expect(sent.ok).toBe(false);
      if (sent.ok) return;
      expect(sent.error).toMatchObject({
        code: 'invalid_input',
        field: 'settings.locale',
        received: tooLong,
      });
    });
  });

  describe('status transitions', () => {
    async function withSlot(signupId: string): Promise<void> {
      const r = await addSlot(fx.db, fx.actor, signupId, {
        values: {},
        capacity: 1,
      });
      if (!r.ok) throw new Error(`slot setup failed: ${r.error.message}`);
    }

    async function refusedPublishes(signupId: string) {
      const rows = await fx.db
        .select({ payload: activity.payload })
        .from(activity)
        .where(
          and(eq(activity.signupId, signupId), eq(activity.eventType, 'signup.publish_refused')),
        );
      return rows.map((r) => r.payload);
    }

    it('recordPublishCheck never fails the publish it describes, even when its read does', async () => {
      // Telemetry: a database that won't answer leaves the check to show.
      const down = {
        select: () => {
          throw new Error('connection lost');
        },
      } as unknown as Db;
      await expect(
        recordPublishCheck(down, fx.actor, 'sig_any', { kind: 'no_slots' }),
      ).resolves.toEqual({ ok: true, value: null });
    });

    it('publishSignup moves draft → open and stamps opensAt', async () => {
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput('Pub'));
      if (!created.ok) throw new Error('setup failed');
      await withSlot(created.value.id);

      const r = await publishSignup(fx.db, fx.actor, created.value.id);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.status).toBe('open');
      expect(r.value.opensAt).toBeInstanceOf(Date);
    });

    it('publishSignup rejects when no slots', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Empty'),
        { template: { id: 'empty', fields: [], slots: [] } },
      );
      if (!created.ok) throw new Error('setup failed');

      const r = await publishSignup(fx.db, fx.actor, created.value.id);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('conflict');
      expect(r.error.message).toBe('publish requires at least one slot');
      expect(r.error.suggestion).toBe('add a slot before publishing');
      expect(await refusedPublishes(created.value.id)).toEqual([
        { code: 'conflict', reason: 'no_slots' },
      ]);
    });

    it('publishSignup rejects when not in draft', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Twice'),
      );
      if (!created.ok) throw new Error('setup failed');
      await withSlot(created.value.id);
      const first = await publishSignup(fx.db, fx.actor, created.value.id);
      if (!first.ok) throw new Error('setup failed');

      const r = await publishSignup(fx.db, fx.actor, created.value.id);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('conflict');
      expect(r.error.received).toBe('open');
      expect(r.error.expected).toBe('draft');
      // Already open: a second click, not a publish anyone was refused.
      expect(await refusedPublishes(created.value.id)).toEqual([]);
    });

    it('records a publish refused because the signup was closed meanwhile', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Stale'),
      );
      if (!created.ok) throw new Error('setup failed');
      await withSlot(created.value.id);
      if (!(await publishSignup(fx.db, fx.actor, created.value.id)).ok)
        throw new Error('setup failed');
      if (!(await closeSignup(fx.db, fx.actor, created.value.id)).ok)
        throw new Error('setup failed');

      const r = await publishSignup(fx.db, fx.actor, created.value.id);
      expect(r.ok).toBe(false);
      expect(await refusedPublishes(created.value.id)).toEqual([
        { code: 'conflict', reason: 'not_draft', status: 'closed' },
      ]);
    });

    it('records no refused publish for a publish that worked, or a refused close', async () => {
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput('Fine'));
      if (!created.ok) throw new Error('setup failed');
      await withSlot(created.value.id);
      expect((await closeSignup(fx.db, fx.actor, created.value.id)).ok).toBe(false);
      expect((await publishSignup(fx.db, fx.actor, created.value.id)).ok).toBe(true);
      expect(await refusedPublishes(created.value.id)).toEqual([]);
    });

    describe('publishSignup and closesAt', () => {
      async function publishedRows(signupId: string) {
        const rows = await fx.db
          .select({ payload: activity.payload })
          .from(activity)
          .where(and(eq(activity.signupId, signupId), eq(activity.eventType, 'signup.published')));
        return rows.map((r) => r.payload);
      }

      it('removes a closing time that has passed, keeps it in the row, and takes sign-ups', async () => {
        const { signupId, slotId } = await draftWithOneSlot('Publish past its closing time');
        const passed = new Date(Date.now() - 60 * 1000);
        const set = await updateSignup(fx.db, fx.actor, signupId, {
          closesAt: passed.toISOString(),
        });
        if (!set.ok) throw new Error('setup failed');

        const r = await publishSignup(fx.db, fx.actor, signupId);
        expect(r.ok, JSON.stringify(r)).toBe(true);
        if (!r.ok) return;
        expect(r.value.status).toBe('open');
        expect(r.value.closesAt).toBeNull();
        expect(await publishedRows(signupId)).toEqual([
          { from: 'draft', to: 'open', clearedClosesAt: passed.toISOString() },
        ]);
        const signedUp = await commitToSlot(fx.db, slotId, {
          name: 'Pat Example',
          email: 'pat@example.com',
          quantity: 1,
        });
        expect(signedUp.ok, JSON.stringify(signedUp)).toBe(true);
      });

      it('keeps a closing time that is still to come', async () => {
        const { signupId } = await draftWithOneSlot('Publish before its closing time');
        const later = new Date(Date.now() + 60 * 60 * 1000);
        const set = await updateSignup(fx.db, fx.actor, signupId, {
          closesAt: later.toISOString(),
        });
        if (!set.ok) throw new Error('setup failed');

        const r = await publishSignup(fx.db, fx.actor, signupId);
        expect(r.ok, JSON.stringify(r)).toBe(true);
        if (!r.ok) return;
        expect(r.value.closesAt).toEqual(later);
        expect(await publishedRows(signupId)).toEqual([{ from: 'draft', to: 'open' }]);
      });
    });

    it('closeSignup moves open → closed', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Close me'),
      );
      if (!created.ok) throw new Error('setup failed');
      await withSlot(created.value.id);
      const pub = await publishSignup(fx.db, fx.actor, created.value.id);
      if (!pub.ok) throw new Error('setup failed');

      const r = await closeSignup(fx.db, fx.actor, created.value.id);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.status).toBe('closed');
    });

    it('closeSignup rejects from draft', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Still draft'),
      );
      if (!created.ok) throw new Error('setup failed');

      const r = await closeSignup(fx.db, fx.actor, created.value.id);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('conflict');
      expect(r.error.received).toBe('draft');
    });

    it('archiveSignup moves any status → archived (no `from` constraint)', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Archive me'),
      );
      if (!created.ok) throw new Error('setup failed');

      const r = await archiveSignup(fx.db, fx.actor, created.value.id);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.status).toBe('archived');
    });

    async function draftWithOneSlot(title: string): Promise<{ signupId: string; slotId: string }> {
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput(title), {
        template: { id: 'empty', fields: [], slots: [] },
      });
      if (!created.ok) throw new Error('setup failed');
      const slot = await addSlot(fx.db, fx.actor, created.value.id, { values: {}, capacity: 1 });
      if (!slot.ok) throw new Error(`slot setup failed: ${slot.error.message}`);
      return { signupId: created.value.id, slotId: slot.value.id };
    }

    async function statusOf(signupId: string) {
      const [row] = await fx.db.select().from(signups).where(eq(signups.id, signupId));
      return row?.status;
    }

    it('an archive racing a publish ends as one of the two serial orders, never open', async () => {
      for (let i = 0; i < 10; i++) {
        const { signupId } = await draftWithOneSlot(`Archive vs publish ${i}`);
        const [archived, published] = await Promise.all([
          archiveSignup(fx.db, fx.actor, signupId),
          publishSignup(fx.db, fx.actor, signupId),
        ]);
        expect(archived.ok).toBe(true);
        // Publish first, then archive: both succeed. Archive first: the
        // publish finds an archived signup and is refused.
        if (!published.ok) expect(published.error.code).toBe('conflict');
        expect(await statusOf(signupId)).toBe('archived');
      }
    });

    it('a publish waiting on an archive sees the archived status and is refused', async () => {
      const { signupId } = await draftWithOneSlot('Publish behind archive');
      let publishing: ReturnType<typeof publishSignup> | undefined;
      const held = fx.db.transaction(async (tx) => {
        const archived = await archiveSignup(tx as unknown as Db, fx.actor, signupId);
        expect(archived.ok, JSON.stringify(archived)).toBe(true);
        publishing = publishSignup(fx.db, fx.actor, signupId);
        await untilServiceBlockedOn(fx.db, tx, publishing);
      });
      await held.finally(() => settle(publishing));

      const r = await publishing!;
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe('conflict');
        expect(r.error.received).toBe('archived');
      }
      expect(await statusOf(signupId)).toBe('archived');
    });

    it('two closes at once: one succeeds, one conflicts, one signup.closed row', async () => {
      const { signupId } = await draftWithOneSlot('Double close');
      const pub = await publishSignup(fx.db, fx.actor, signupId);
      if (!pub.ok) throw new Error('setup failed');

      const results = await Promise.all([
        closeSignup(fx.db, fx.actor, signupId),
        closeSignup(fx.db, fx.actor, signupId),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      const refused = results.find((r) => !r.ok);
      expect(refused && !refused.ok && refused.error.code).toBe('conflict');

      const acts = await fx.db.select().from(activity).where(eq(activity.signupId, signupId));
      expect(acts.filter((a) => a.eventType === 'signup.closed')).toHaveLength(1);
    });

    describe('reopenSignup', () => {
      async function closedWithOneSlot(
        title: string,
      ): Promise<{ signupId: string; slotId: string }> {
        const made = await draftWithOneSlot(title);
        if (!(await publishSignup(fx.db, fx.actor, made.signupId)).ok)
          throw new Error('setup failed');
        if (!(await closeSignup(fx.db, fx.actor, made.signupId)).ok)
          throw new Error('setup failed');
        return made;
      }

      async function reopenedRows(signupId: string) {
        const rows = await fx.db
          .select({ payload: activity.payload })
          .from(activity)
          .where(and(eq(activity.signupId, signupId), eq(activity.eventType, 'signup.reopened')));
        return rows.map((r) => r.payload);
      }

      it('moves closed → open, keeping opensAt and the people signed up', async () => {
        const { signupId, slotId } = await draftWithOneSlot('Reopen me');
        const pub = await publishSignup(fx.db, fx.actor, signupId);
        if (!pub.ok) throw new Error('setup failed');
        const signedUp = await commitToSlot(fx.db, slotId, {
          name: 'Pat Example',
          email: 'pat@example.com',
          quantity: 1,
        });
        if (!signedUp.ok) throw new Error(`sign-up failed: ${signedUp.error.message}`);
        if (!(await closeSignup(fx.db, fx.actor, signupId)).ok) throw new Error('setup failed');

        const r = await reopenSignup(fx.db, fx.actor, signupId);
        expect(r.ok, JSON.stringify(r)).toBe(true);
        if (!r.ok) return;
        expect(r.value.status).toBe('open');
        expect(r.value.opensAt).toEqual(pub.value.opensAt);
        expect(await reopenedRows(signupId)).toEqual([{ from: 'closed', to: 'open' }]);
        expect(await committedBySlot(fx.db, await signupRef(fx.db, signupId))).toEqual({
          [slotId]: 1,
        });
      });

      it('refuses a draft, an open signup and an archived one, and writes no row', async () => {
        const draft = await draftWithOneSlot('Reopen a draft');
        const open = await draftWithOneSlot('Reopen an open one');
        if (!(await publishSignup(fx.db, fx.actor, open.signupId)).ok)
          throw new Error('setup failed');
        const archived = await closedWithOneSlot('Reopen an archived one');
        if (!(await archiveSignup(fx.db, fx.actor, archived.signupId)).ok) {
          throw new Error('setup failed');
        }

        const cases = [
          [draft.signupId, 'draft'],
          [open.signupId, 'open'],
          [archived.signupId, 'archived'],
        ] as const;
        for (const [signupId, status] of cases) {
          const r = await reopenSignup(fx.db, fx.actor, signupId);
          expect(r.ok, status).toBe(false);
          if (r.ok) continue;
          expect(r.error.code, status).toBe('conflict');
          expect(r.error.field, status).toBe('status');
          expect(r.error.received, status).toBe(status);
          expect(r.error.expected, status).toBe('closed');
          expect(r.error.message, status).toBe(`cannot reopen a signup that is ${status}`);
          expect(await statusOf(signupId)).toBe(status);
          expect(await reopenedRows(signupId)).toEqual([]);
        }
      });

      it('says a deleted signup is not found, and refuses a viewer', async () => {
        const gone = await closedWithOneSlot('Reopen a deleted one');
        if (!(await deleteSignup(fx.db, fx.actor, gone.signupId)).ok)
          throw new Error('setup failed');
        const r = await reopenSignup(fx.db, fx.actor, gone.signupId);
        expect(!r.ok && r.error.code).toBe('not_found');

        const kept = await closedWithOneSlot('Reopen as a viewer');
        const viewer: Actor = {
          kind: 'organizer',
          id: makeId('org'),
          email: 'viewer@example.test',
          workspaceIds: [fx.workspaceId],
          workspaceRoles: { [fx.workspaceId]: 'viewer' },
        };
        await expect(reopenSignup(fx.db, viewer, kept.signupId)).rejects.toThrow(/cannot modify/);
        expect(await statusOf(kept.signupId)).toBe('closed');
        expect(await reopenedRows(kept.signupId)).toEqual([]);
      });

      it('removes a closing time that has passed, keeps it in the row, and takes sign-ups again', async () => {
        const { signupId, slotId } = await closedWithOneSlot('Reopen past its closing time');
        const passed = new Date(Date.now() - 60 * 60 * 1000);
        const set = await updateSignup(fx.db, fx.actor, signupId, {
          closesAt: passed.toISOString(),
        });
        if (!set.ok) throw new Error('setup failed');

        const r = await reopenSignup(fx.db, fx.actor, signupId);
        expect(r.ok, JSON.stringify(r)).toBe(true);
        if (!r.ok) return;
        expect(r.value.closesAt).toBeNull();
        expect(await reopenedRows(signupId)).toEqual([
          { from: 'closed', to: 'open', clearedClosesAt: passed.toISOString() },
        ]);
        const signedUp = await commitToSlot(fx.db, slotId, {
          name: 'Sam Example',
          email: 'sam@example.com',
          quantity: 1,
        });
        expect(signedUp.ok, JSON.stringify(signedUp)).toBe(true);
      });

      it('keeps a closing time that is still to come', async () => {
        const { signupId } = await closedWithOneSlot('Reopen before its closing time');
        const later = new Date(Date.now() + 60 * 60 * 1000);
        const set = await updateSignup(fx.db, fx.actor, signupId, {
          closesAt: later.toISOString(),
        });
        if (!set.ok) throw new Error('setup failed');

        const r = await reopenSignup(fx.db, fx.actor, signupId);
        expect(r.ok, JSON.stringify(r)).toBe(true);
        if (!r.ok) return;
        expect(r.value.closesAt).toEqual(later);
        expect(await reopenedRows(signupId)).toEqual([{ from: 'closed', to: 'open' }]);
      });

      it('reopens an open signup whose closing time has passed, removing it, and takes sign-ups again', async () => {
        const { signupId, slotId } = await draftWithOneSlot('Open past its closing time');
        if (!(await publishSignup(fx.db, fx.actor, signupId)).ok) throw new Error('setup failed');
        const passed = new Date(Date.now() - 60 * 60 * 1000);
        const set = await updateSignup(fx.db, fx.actor, signupId, {
          closesAt: passed.toISOString(),
        });
        if (!set.ok) throw new Error('setup failed');
        const turnedAway = await commitToSlot(fx.db, slotId, {
          name: 'Sam Example',
          email: 'sam@example.com',
          quantity: 1,
        });
        expect(turnedAway.ok).toBe(false);

        const r = await reopenSignup(fx.db, fx.actor, signupId);
        expect(r.ok, JSON.stringify(r)).toBe(true);
        if (!r.ok) return;
        expect(r.value.status).toBe('open');
        expect(r.value.closesAt).toBeNull();
        expect(await reopenedRows(signupId)).toEqual([
          { from: 'open', to: 'open', clearedClosesAt: passed.toISOString() },
        ]);
        const signedUp = await commitToSlot(fx.db, slotId, {
          name: 'Sam Example',
          email: 'sam@example.com',
          quantity: 1,
        });
        expect(signedUp.ok, JSON.stringify(signedUp)).toBe(true);
      });

      it('still refuses an open signup whose closing time is still to come', async () => {
        const { signupId } = await draftWithOneSlot('Open before its closing time');
        if (!(await publishSignup(fx.db, fx.actor, signupId)).ok) throw new Error('setup failed');
        const later = new Date(Date.now() + 60 * 60 * 1000);
        const set = await updateSignup(fx.db, fx.actor, signupId, {
          closesAt: later.toISOString(),
        });
        if (!set.ok) throw new Error('setup failed');

        const r = await reopenSignup(fx.db, fx.actor, signupId);
        expect(r.ok).toBe(false);
        if (r.ok) return;
        expect(r.error.code).toBe('conflict');
        expect(r.error.field).toBe('status');
        expect(r.error.received).toBe('open');
        expect(r.error.expected).toBe('closed');
        expect(r.error.details).toEqual({ reason: 'status_changed' });
        expect(await reopenedRows(signupId)).toEqual([]);
      });

      it('refuses a signup with no slots left, saying reopen, and records no refused publish', async () => {
        const { signupId, slotId } = await closedWithOneSlot('Reopen with no slots');
        const deleted = await deleteSlot(fx.db, fx.actor, slotId, { force: true });
        if (!deleted.ok) throw new Error(`slot delete failed: ${deleted.error.message}`);

        const r = await reopenSignup(fx.db, fx.actor, signupId);
        expect(r.ok).toBe(false);
        if (r.ok) return;
        expect(r.error.code).toBe('conflict');
        expect(r.error.field).toBe('slots');
        expect(r.error.message).toBe('reopen requires at least one slot');
        expect(r.error.suggestion).toBe('add a slot before reopening');
        expect(await statusOf(signupId)).toBe('closed');
        expect(await refusedPublishes(signupId)).toEqual([]);
      });

      it('close, reopen and close again each work, and are logged in that order', async () => {
        const { signupId } = await closedWithOneSlot('Round trip');
        expect((await reopenSignup(fx.db, fx.actor, signupId)).ok).toBe(true);
        expect((await closeSignup(fx.db, fx.actor, signupId)).ok).toBe(true);

        const rows = await fx.db
          .select({ eventType: activity.eventType, payload: activity.payload })
          .from(activity)
          .where(eq(activity.signupId, signupId))
          .orderBy(activity.occurredAt);
        expect(
          rows
            .filter((r) => r.eventType !== 'signup.created' && r.eventType !== 'slot.created')
            .map((r) => [r.eventType, r.payload]),
        ).toEqual([
          ['signup.published', { from: 'draft', to: 'open' }],
          ['signup.closed', { from: 'open', to: 'closed' }],
          ['signup.reopened', { from: 'closed', to: 'open' }],
          ['signup.closed', { from: 'open', to: 'closed' }],
        ]);
        expect(await statusOf(signupId)).toBe('closed');
      });

      it('two reopens at once: one succeeds, one conflicts, one signup.reopened row', async () => {
        const { signupId } = await closedWithOneSlot('Double reopen');
        const results = await Promise.all([
          reopenSignup(fx.db, fx.actor, signupId),
          reopenSignup(fx.db, fx.actor, signupId),
        ]);
        expect(results.filter((r) => r.ok)).toHaveLength(1);
        const refused = results.find((r) => !r.ok);
        expect(refused && !refused.ok && refused.error.code).toBe('conflict');
        expect(await reopenedRows(signupId)).toHaveLength(1);
      });

      it('a reopen racing an archive always ends archived', async () => {
        for (let i = 0; i < 10; i++) {
          const { signupId } = await closedWithOneSlot(`Reopen vs archive ${i}`);
          const [archived, reopened] = await Promise.all([
            archiveSignup(fx.db, fx.actor, signupId),
            reopenSignup(fx.db, fx.actor, signupId),
          ]);
          expect(archived.ok).toBe(true);
          // Reopen first, then archive: both succeed. Archive first: the
          // reopen finds an archived signup and is refused.
          if (!reopened.ok) expect(reopened.error.code).toBe('conflict');
          expect(await statusOf(signupId)).toBe('archived');
        }
      });
    });

    it('a publish waiting on the delete of the last slot is refused', async () => {
      const { signupId, slotId } = await draftWithOneSlot('Publish behind slot delete');
      let publishing: ReturnType<typeof publishSignup> | undefined;
      // deleteSlot holds the slot row, not the signup's, so only the slot
      // lock can make the publish wait for it.
      const held = fx.db.transaction(async (tx) => {
        const deleted = await deleteSlot(tx as unknown as Db, fx.actor, slotId, { force: true });
        expect(deleted.ok, JSON.stringify(deleted)).toBe(true);
        publishing = publishSignup(fx.db, fx.actor, signupId);
        await untilServiceBlockedOn(fx.db, tx, publishing);
      });
      await held.finally(() => settle(publishing));

      const r = await publishing!;
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe('conflict');
        expect(r.error.message).toMatch(/at least one slot/);
      }
      expect(await statusOf(signupId)).toBe('draft');
    });

    it('a publish does not deadlock with someone part-way through signing up', async () => {
      const { signupId, slotId } = await draftWithOneSlot('Publish during sign-up');
      const r = await whileSigningUp(fx.db, { signupId, workspaceId: fx.workspaceId, slotId }, () =>
        publishSignup(fx.db, fx.actor, signupId),
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);
    });
  });

  describe('findDraftForOrganizer', () => {
    it("returns a live draft's id to a member of its workspace", async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('My draft'),
      );
      if (!created.ok) throw new Error('setup failed');

      const r = await findDraftForOrganizer(fx.db, fx.actor, created.value.slug);
      expect(r).toEqual({ ok: true, value: { id: created.value.id } });
    });

    it('finds the draft for a viewer too', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Viewed'),
      );
      if (!created.ok) throw new Error('setup failed');
      const viewer: Actor = {
        kind: 'organizer',
        id: makeId('org'),
        email: 'viewer@example.com',
        workspaceIds: [fx.workspaceId],
        workspaceRoles: { [fx.workspaceId]: 'viewer' },
      };

      const r = await findDraftForOrganizer(fx.db, viewer, created.value.slug);
      expect(r.ok).toBe(true);
    });

    it('refuses an organizer from another workspace', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Not yours'),
      );
      if (!created.ok) throw new Error('setup failed');

      const otherFx = await setupWorkspace();
      try {
        await expect(
          findDraftForOrganizer(otherFx.db, otherFx.actor, created.value.slug),
        ).rejects.toThrow(/not a member/);
      } finally {
        await teardownWorkspace(otherFx.db, otherFx.workspaceId, otherFx.organizerId);
      }
    });

    it('returns not_found for a published signup', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Out there'),
      );
      if (!created.ok) throw new Error('setup failed');
      await addSlot(fx.db, fx.actor, created.value.id, { values: {}, capacity: 1 });
      const pub = await publishSignup(fx.db, fx.actor, created.value.id);
      if (!pub.ok) throw new Error('setup failed');

      const r = await findDraftForOrganizer(fx.db, fx.actor, created.value.slug);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('not_found');
    });

    it('returns not_found for a deleted draft', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Binned'),
      );
      if (!created.ok) throw new Error('setup failed');
      const del = await deleteSignup(fx.db, fx.actor, created.value.id);
      if (!del.ok) throw new Error('setup failed');

      const r = await findDraftForOrganizer(fx.db, fx.actor, created.value.slug);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('not_found');
    });
  });

  describe('getPublicSignup', () => {
    it('returns ok for an open signup', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Public open'),
      );
      if (!created.ok) throw new Error('setup failed');
      const slotR = await addSlot(fx.db, fx.actor, created.value.id, {
        values: {},
        capacity: 1,
      });
      if (!slotR.ok) throw new Error('setup failed');
      const pub = await publishSignup(fx.db, fx.actor, created.value.id);
      if (!pub.ok) throw new Error('setup failed');

      const r = await getPublicSignup(fx.db, pub.value.slug);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.id).toBe(created.value.id);
      expect(r.value.committedBySlot).toEqual({});
    });

    describe('who holds each slot', () => {
      async function signedUpTo(settings: Record<string, unknown>) {
        const created = await createSignup(fx.db, fx.actor, fx.workspaceId, {
          ...validCreateInput('Who brings what'),
          settings,
        });
        if (!created.ok) throw new Error('setup failed');
        const first = await addSlot(fx.db, fx.actor, created.value.id, {
          values: {},
          capacity: 10,
        });
        const second = await addSlot(fx.db, fx.actor, created.value.id, {
          values: {},
          capacity: 10,
        });
        if (!first.ok || !second.ok) throw new Error('slot setup failed');
        const pub = await publishSignup(fx.db, fx.actor, created.value.id);
        if (!pub.ok) throw new Error('setup failed');
        for (const input of [
          { name: 'Pat', email: 'pat@example.com', notes: ' Trifle ', quantity: 1 },
          { name: 'Sam', email: 'sam@example.com', quantity: 2 },
          { name: 'Lee', email: 'lee@example.com', notes: 'Gone', quantity: 1 },
        ]) {
          const r = await commitToSlot(fx.db, first.value.id, input);
          if (!r.ok) throw new Error(r.error.message);
          if (input.name === 'Lee') {
            await fx.db
              .update(commitments)
              .set({ status: 'cancelled', cancelledAt: new Date() })
              .where(eq(commitments.id, r.value.commitment.id));
          }
        }
        return { slug: pub.value.slug, first: first.value.id, second: second.value.id };
      }

      it('lists the names and notes of those holding a place, never an email', async () => {
        const { slug, first, second } = await signedUpTo({ showNamesAndNotes: true });
        const r = await getPublicSignup(fx.db, slug);
        if (!r.ok) throw new Error('public read failed');
        expect(r.value.committedBySlot).toEqual({ [first]: 3 });
        expect(r.value.peopleBySlot).toEqual({
          [first]: [
            { name: 'Pat', note: 'Trifle', quantity: 1 },
            { name: 'Sam', note: '', quantity: 2 },
          ],
        });
        expect(r.value.peopleBySlot?.[second]).toBeUndefined();
        expect(JSON.stringify(r.value.peopleBySlot)).not.toContain('@example.com');
      });

      it('loads nobody for a signup that keeps names to the organizer', async () => {
        const { slug, first } = await signedUpTo({});
        const r = await getPublicSignup(fx.db, slug);
        if (!r.ok) throw new Error('public read failed');
        expect(r.value.committedBySlot).toEqual({ [first]: 3 });
        expect(r.value).not.toHaveProperty('peopleBySlot');
      });
    });

    it('returns ok for a closed signup', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Public closed'),
      );
      if (!created.ok) throw new Error('setup failed');
      await addSlot(fx.db, fx.actor, created.value.id, {
        values: {},
        capacity: 1,
      });
      const pub = await publishSignup(fx.db, fx.actor, created.value.id);
      if (!pub.ok) throw new Error('setup failed');
      const closed = await closeSignup(fx.db, fx.actor, created.value.id);
      if (!closed.ok) throw new Error('setup failed');

      const r = await getPublicSignup(fx.db, pub.value.slug);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.status).toBe('closed');
    });

    it('returns not_found with received=draft for a draft signup', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Still hidden'),
      );
      if (!created.ok) throw new Error('setup failed');

      const r = await getPublicSignup(fx.db, created.value.slug);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('not_found');
      expect(r.error.received).toBe('draft');
      expect(r.error.message).toMatch(/not yet published/);
    });

    it('returns not_found with received=archived for an archived signup', async () => {
      const created = await createSignup(fx.db, fx.actor, fx.workspaceId, validCreateInput('Gone'));
      if (!created.ok) throw new Error('setup failed');
      const arch = await archiveSignup(fx.db, fx.actor, created.value.id);
      if (!arch.ok) throw new Error('setup failed');

      const r = await getPublicSignup(fx.db, created.value.slug);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('not_found');
      expect(r.error.received).toBe('archived');
      expect(r.error.message).toMatch(/no longer available/);
    });

    it('returns not_found without `received` for an unknown slug', async () => {
      const r = await getPublicSignup(fx.db, 'definitely-not-a-real-slug-xyz');
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('not_found');
      expect(r.error.received).toBeUndefined();
    });

    it('rejects a single commit whose quantity exceeds capacity', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Cap qty'),
      );
      if (!created.ok) throw new Error('setup failed');
      const slotR = await addSlot(fx.db, fx.actor, created.value.id, { values: {}, capacity: 1 });
      if (!slotR.ok) throw new Error('slot setup failed');
      const pub = await publishSignup(fx.db, fx.actor, created.value.id);
      if (!pub.ok) throw new Error('setup failed');

      const r = await commitToSlot(fx.db, slotR.value.id, {
        name: 'Sarah',
        email: 'sarah@example.com',
        quantity: 5,
      });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('capacity_full');

      const acts = await fx.db
        .select()
        .from(activity)
        .where(eq(activity.signupId, created.value.id));
      const failures = acts.filter((a) => a.eventType === 'commitment.attempt_failed');
      expect(failures).toHaveLength(1);
      expect((failures[0]!.payload as Record<string, unknown>).reason).toBe('capacity_full');
      expect((failures[0]!.payload as Record<string, unknown>).slotId).toBe(slotR.value.id);

      const pubR = await getPublicSignup(fx.db, created.value.slug);
      if (!pubR.ok) throw new Error('public read failed');
      expect(pubR.value.committedBySlot).toEqual({});
    });

    it('logs commitment.attempt_failed with reason=closed when committing to a closed signup', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Closed for commit'),
      );
      if (!created.ok) throw new Error('setup failed');
      const slotR = await addSlot(fx.db, fx.actor, created.value.id, { values: {}, capacity: 5 });
      if (!slotR.ok) throw new Error('slot setup failed');
      const pub = await publishSignup(fx.db, fx.actor, created.value.id);
      if (!pub.ok) throw new Error('setup failed');
      const closed = await closeSignup(fx.db, fx.actor, created.value.id);
      if (!closed.ok) throw new Error('setup failed');

      const r = await commitToSlot(fx.db, slotR.value.id, {
        name: 'Late',
        email: 'late@example.com',
        quantity: 1,
      });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('closed');

      const acts = await fx.db
        .select()
        .from(activity)
        .where(eq(activity.signupId, created.value.id));
      const failures = acts.filter((a) => a.eventType === 'commitment.attempt_failed');
      expect(failures).toHaveLength(1);
      expect((failures[0]!.payload as Record<string, unknown>).reason).toBe('closed');
    });

    it('reports committedBySlot as sum of quantities', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Qty sum'),
      );
      if (!created.ok) throw new Error('setup failed');
      const slotR = await addSlot(fx.db, fx.actor, created.value.id, { values: {}, capacity: 10 });
      if (!slotR.ok) throw new Error('slot setup failed');
      const pub = await publishSignup(fx.db, fx.actor, created.value.id);
      if (!pub.ok) throw new Error('setup failed');

      const a = await commitToSlot(fx.db, slotR.value.id, {
        name: 'A',
        email: 'a@example.com',
        quantity: 3,
      });
      if (!a.ok) throw new Error('first commit failed');
      const b = await commitToSlot(fx.db, slotR.value.id, {
        name: 'B',
        email: 'b@example.com',
        quantity: 4,
      });
      if (!b.ok) throw new Error('second commit failed');

      const pubR = await getPublicSignup(fx.db, created.value.slug);
      if (!pubR.ok) throw new Error('public read failed');
      expect(pubR.value.committedBySlot[slotR.value.id]).toBe(7);

      const c = await commitToSlot(fx.db, slotR.value.id, {
        name: 'C',
        email: 'c@example.com',
        quantity: 4,
      });
      expect(c.ok).toBe(false);
      if (c.ok) return;
      expect(c.error.code).toBe('capacity_full');
    });

    it('returns not_found without `received` when soft-deleted', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Deleted'),
      );
      if (!created.ok) throw new Error('setup failed');
      await fx.db
        .update(signups)
        .set({ deletedAt: new Date() })
        .where(eq(signups.id, created.value.id));

      const r = await getPublicSignup(fx.db, created.value.slug);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('not_found');
      expect(r.error.received).toBeUndefined();
    });

    it('answers from a row already read, without reading the signup again', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Read once'),
      );
      if (!created.ok) throw new Error('setup failed');
      const slotR = await addSlot(fx.db, fx.actor, created.value.id, { values: {}, capacity: 2 });
      if (!slotR.ok) throw new Error('slot setup failed');
      if (!(await publishSignup(fx.db, fx.actor, created.value.id)).ok) {
        throw new Error('setup failed');
      }
      const row = await getSignupRowBySlug(fx.db, created.value.slug);
      if (!row) throw new Error('row read failed');
      // Renamed after the read: a second read of the signup would see this.
      await fx.db
        .update(signups)
        .set({ title: 'Renamed since' })
        .where(eq(signups.id, created.value.id));

      const r = await getPublicSignup(fx.db, row);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.title).toBe('Read once');
      expect(r.value.slots.map((s) => s.id)).toContain(slotR.value.id);
      expect(r.value.committedBySlot).toEqual({});
    });

    it('gives a row the same answers as its slug: draft, archived and none', async () => {
      const draft = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Row draft'),
      );
      if (!draft.ok) throw new Error('setup failed');
      const archived = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Row archived'),
      );
      if (!archived.ok) throw new Error('setup failed');
      if (!(await archiveSignup(fx.db, fx.actor, archived.value.id)).ok) {
        throw new Error('setup failed');
      }

      for (const slug of [draft.value.slug, archived.value.slug, 'no-such-signup-xyz']) {
        const fromRow = await getPublicSignup(fx.db, await getSignupRowBySlug(fx.db, slug));
        expect(fromRow).toEqual(await getPublicSignup(fx.db, slug));
        expect(fromRow.ok).toBe(false);
      }
    });

    // getSignupRowBySlug skips deleted rows, so only a row read some other way
    // gets here; this check is then all that keeps it off the public page.
    it('refuses a row that was deleted, as plainly as a slug nobody has', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Row deleted'),
      );
      if (!created.ok) throw new Error('setup failed');
      if (!(await publishSignup(fx.db, fx.actor, created.value.id)).ok) {
        throw new Error('setup failed');
      }
      const row = await getSignupRowBySlug(fx.db, created.value.slug);
      if (!row) throw new Error('row read failed');
      expect((await getPublicSignup(fx.db, row)).ok).toBe(true);

      expect(await getPublicSignup(fx.db, { ...row, deletedAt: new Date() })).toEqual({
        ok: false,
        error: { code: 'not_found', message: 'signup not found' },
      });
    });
  });

  describe('getSignupRowBySlug', () => {
    it('returns a draft, an open and an archived signup, for the page to tell apart', async () => {
      const statuses: string[] = [];
      for (const [title, publish, archive] of [
        ['Slug draft', false, false],
        ['Slug open', true, false],
        ['Slug archived', true, true],
      ] as const) {
        const created = await createSignup(
          fx.db,
          fx.actor,
          fx.workspaceId,
          validCreateInput(title),
        );
        if (!created.ok) throw new Error('setup failed');
        if (publish) {
          await addSlot(fx.db, fx.actor, created.value.id, { values: {}, capacity: 1 });
          if (!(await publishSignup(fx.db, fx.actor, created.value.id)).ok) {
            throw new Error('publish failed');
          }
        }
        if (archive && !(await archiveSignup(fx.db, fx.actor, created.value.id)).ok) {
          throw new Error('archive failed');
        }
        const row = await getSignupRowBySlug(fx.db, created.value.slug);
        expect(row?.id).toBe(created.value.id);
        statuses.push(row?.status ?? 'missing');
      }
      expect(statuses).toEqual(['draft', 'open', 'archived']);
    });

    it('skips a deleted signup', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Slug deleted'),
      );
      if (!created.ok) throw new Error('setup failed');
      if (!(await deleteSignup(fx.db, fx.actor, created.value.id)).ok) {
        throw new Error('delete failed');
      }
      expect(await getSignupRowBySlug(fx.db, created.value.slug)).toBeNull();
    });

    it('returns null for a slug no signup has', async () => {
      expect(await getSignupRowBySlug(fx.db, 'definitely-not-a-real-slug-xyz')).toBeNull();
    });
  });

  describe('deleteSignup', () => {
    it('soft-deletes the signup: sets deletedAt and records signup.deleted with the prior status in payload', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('To delete'),
      );
      if (!created.ok) throw new Error('setup failed');
      expect(created.value.status).toBe('draft');

      const r = await deleteSignup(fx.db, fx.actor, created.value.id);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.deletedAt).toBeInstanceOf(Date);
      // status is preserved so a human can recover by clearing deletedAt
      expect(r.value.status).toBe('draft');

      const acts = await fx.db
        .select()
        .from(activity)
        .where(eq(activity.signupId, created.value.id));
      const deletedEvents = acts.filter((a) => a.eventType === 'signup.deleted');
      expect(deletedEvents).toHaveLength(1);
      expect((deletedEvents[0]!.payload as Record<string, unknown>).status).toBe('draft');
    });

    it('returns not_found for a missing id', async () => {
      const r = await deleteSignup(fx.db, fx.actor, makeId('sig'));
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('not_found');
    });

    it('rejects a foreign-workspace actor before the idempotency branch', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Locked'),
      );
      if (!created.ok) throw new Error('setup failed');
      // Soft-delete first so we know the policy check still fires when the row is already deleted
      const first = await deleteSignup(fx.db, fx.actor, created.value.id);
      if (!first.ok) throw new Error('setup failed');

      const otherFx = await setupWorkspace();
      try {
        await expect(deleteSignup(otherFx.db, otherFx.actor, created.value.id)).rejects.toThrow(
          /not a member/,
        );
      } finally {
        await teardownWorkspace(otherFx.db, otherFx.workspaceId, otherFx.organizerId);
      }
    });

    it('rejects a viewer in the workspace (write guard fires)', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Viewer no-delete'),
      );
      if (!created.ok) throw new Error('setup failed');
      // Synthesize a viewer-role actor scoped to the same workspace.
      // requireWorkspaceWrite reads actor.workspaceRoles, so no DB member row is needed.
      const viewer: Actor = {
        kind: 'organizer',
        id: makeId('org'),
        email: 'viewer@example.test',
        workspaceIds: [fx.workspaceId],
        workspaceRoles: { [fx.workspaceId]: 'viewer' },
      };

      await expect(deleteSignup(fx.db, viewer, created.value.id)).rejects.toThrow(/cannot modify/);
    });

    it('is idempotent: second call returns ok and only one signup.deleted activity is written', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Twice gone'),
      );
      if (!created.ok) throw new Error('setup failed');

      const first = await deleteSignup(fx.db, fx.actor, created.value.id);
      expect(first.ok).toBe(true);
      const second = await deleteSignup(fx.db, fx.actor, created.value.id);
      expect(second.ok).toBe(true);
      if (!first.ok || !second.ok) return;
      // The deletedAt timestamp should be the one written by the first call
      expect(second.value.deletedAt?.getTime()).toBe(first.value.deletedAt?.getTime());

      const acts = await fx.db
        .select()
        .from(activity)
        .where(eq(activity.signupId, created.value.id));
      const deletedEvents = acts.filter((a) => a.eventType === 'signup.deleted');
      expect(deletedEvents).toHaveLength(1);
    });

    it('is concurrency-safe: parallel deletes write a single signup.deleted activity', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Race delete'),
      );
      if (!created.ok) throw new Error('setup failed');

      const [a, b] = await Promise.all([
        deleteSignup(fx.db, fx.actor, created.value.id),
        deleteSignup(fx.db, fx.actor, created.value.id),
      ]);
      expect(a.ok).toBe(true);
      expect(b.ok).toBe(true);

      const acts = await fx.db
        .select()
        .from(activity)
        .where(eq(activity.signupId, created.value.id));
      const deletedEvents = acts.filter((ev) => ev.eventType === 'signup.deleted');
      expect(deletedEvents).toHaveLength(1);
    });

    it('causes getSignupForOrganizer to return not_found (read-path guard)', async () => {
      const created = await createSignup(
        fx.db,
        fx.actor,
        fx.workspaceId,
        validCreateInput('Hidden after delete'),
      );
      if (!created.ok) throw new Error('setup failed');

      const before = await getSignupForOrganizer(fx.db, fx.actor, created.value.id);
      expect(before.ok).toBe(true);

      const del = await deleteSignup(fx.db, fx.actor, created.value.id);
      if (!del.ok) throw new Error('delete failed');

      const after = await getSignupForOrganizer(fx.db, fx.actor, created.value.id);
      expect(after.ok).toBe(false);
      if (after.ok) return;
      expect(after.error.code).toBe('not_found');
    });

    it('excludes deleted signups from listSignupsForWorkspace', async () => {
      const listFx = await setupWorkspace();
      try {
        const keep = await createSignup(
          listFx.db,
          listFx.actor,
          listFx.workspaceId,
          validCreateInput('Keep'),
        );
        const gone = await createSignup(
          listFx.db,
          listFx.actor,
          listFx.workspaceId,
          validCreateInput('Gone'),
        );
        if (!keep.ok || !gone.ok) throw new Error('setup failed');

        const del = await deleteSignup(listFx.db, listFx.actor, gone.value.id);
        if (!del.ok) throw new Error('delete failed');

        const all = await listSignupsForWorkspace(listFx.db, listFx.actor, listFx.workspaceId);
        expect(all.ok).toBe(true);
        if (!all.ok) return;
        const ids = all.value.map((r) => r.id);
        expect(ids).toContain(keep.value.id);
        expect(ids).not.toContain(gone.value.id);
      } finally {
        await teardownWorkspace(listFx.db, listFx.workspaceId, listFx.organizerId);
      }
    });
  });
});
