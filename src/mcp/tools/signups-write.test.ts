import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHIPPED } from '@/i18n/config';
import { newSignupLocale } from '@/i18n/locale';
import { OTHER_LANGUAGE, OTHER_LOCALE } from '@/i18n/testing/locales';
import { ship, shipOnlyEnglish } from '@/i18n/testing/ship';
import { serviceError, ServiceException } from '@/lib/errors';
import { FullDraftSchema } from '@/lib/magic-compose/prompt';
import { err, ok } from '@/lib/result';
import { DESCRIPTION_MAX_LENGTH } from '@/schemas/signups';
import { connectTestClient } from '../testing/client';
import { signupRow, unitContext } from '../testing/fixtures';
import {
  archiveSignupTool,
  closeSignupTool,
  copySignupTool,
  createSignupTool,
  deleteSignupTool,
  publishSignupTool,
  reopenSignupTool,
  updateSignupTool,
} from './signups-write';

// runTool records each failed call; the record has its own tests
// (failed-calls.test.ts), and these calls fail on purpose with no database.
vi.mock('@/mcp/failed-calls', () => ({ recordFailedCall: async () => {} }));

/**
 * The languages signups take, as the tool descriptions list them. The tools
 * build their descriptions once, when they load, so this is read then too:
 * before any test ships a language or calls `shipOnlyEnglish`.
 */
const SIGNUP_LANGUAGES = SHIPPED.participant.join(', ');

const WRITE_TOOLS = [
  createSignupTool,
  copySignupTool,
  updateSignupTool,
  publishSignupTool,
  closeSignupTool,
  reopenSignupTool,
  archiveSignupTool,
  deleteSignupTool,
];

const svc = {
  createSignup: vi.fn(),
  updateSignup: vi.fn(),
  publishSignup: vi.fn(),
  closeSignup: vi.fn(),
  reopenSignup: vi.fn(),
  archiveSignup: vi.fn(),
  deleteSignup: vi.fn(),
  getSignupForOrganizer: vi.fn(),
  listSignupsForWorkspace: vi.fn(),
  copySignup: vi.fn(),
};
vi.mock('@/services/signups', async (importOriginal) => ({
  // Pure, so the real one: it is the check the tests are about.
  checkSignupLocale: (await importOriginal<typeof import('@/services/signups')>())
    .checkSignupLocale,
  createSignup: (...a: unknown[]) => svc.createSignup(...a),
  updateSignup: (...a: unknown[]) => svc.updateSignup(...a),
  publishSignup: (...a: unknown[]) => svc.publishSignup(...a),
  closeSignup: (...a: unknown[]) => svc.closeSignup(...a),
  reopenSignup: (...a: unknown[]) => svc.reopenSignup(...a),
  archiveSignup: (...a: unknown[]) => svc.archiveSignup(...a),
  deleteSignup: (...a: unknown[]) => svc.deleteSignup(...a),
  getSignupForOrganizer: (...a: unknown[]) => svc.getSignupForOrganizer(...a),
  listSignupsForWorkspace: (...a: unknown[]) => svc.listSignupsForWorkspace(...a),
}));
vi.mock('@/services/copy-signup', () => ({
  copySignup: (...a: unknown[]) => svc.copySignup(...a),
}));
// The instance's DEFAULT_LOCALE as each test sets it. Unit tests have no
// DATABASE_URL, so the real getEnv() would throw.
const instance = vi.hoisted(() => ({ defaultLocale: undefined as string | undefined }));
vi.mock('@/i18n/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/server')>()),
  instanceDefaultLocale: () => instance.defaultLocale,
}));
const consume = vi.fn(async (..._args: unknown[]) => {});
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, consumeRateLimit: (...a: unknown[]) => consume(...a) };
});
vi.mock('@/mcp/links', () => ({
  signupLinks: (r: { id: string; slug: string }) => ({
    edit: `e/${r.id}`,
    preview: `v/${r.id}`,
    public: `p/${r.slug}`,
  }),
}));

const ctx = unitContext();
const row = signupRow({
  slug: 'snack-rota',
  title: 'Snack rota',
  description: '',
  settings: { groupByFieldRefs: ['date'], sendReminders: true, allowNotes: true },
});

/** What the read service hands back for the signup `create_signup` just made. */
const created = {
  ...row,
  fields: [
    { id: 'fld_1', ref: 'date', label: 'Date', fieldType: 'date', sortOrder: 0, config: {} },
    { id: 'fld_2', ref: 'what', label: 'What', fieldType: 'text', sortOrder: 1, config: {} },
  ],
  slots: [
    { id: 'slot_1', values: { what: 'Fruit' }, capacity: 2, status: 'open', sortOrder: 0 },
    { id: 'slot_2', values: { what: 'Crackers' }, capacity: null, status: 'open', sortOrder: 1 },
  ],
};

beforeEach(() => {
  for (const f of Object.values(svc)) f.mockReset();
  consume.mockClear();
});

describe('create_signup', () => {
  it('converts the draft, meters the organizer, and creates everything in one call', async () => {
    // From before any launch, so the signup stores no language: the block
    // on the signup's language below covers what it stores once one has.
    shipOnlyEnglish();
    svc.createSignup.mockResolvedValueOnce(ok(row));
    svc.getSignupForOrganizer.mockResolvedValueOnce(ok(created));
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Snack rota',
        fields: [
          { ref: 'date', label: 'Date', fieldType: 'date' },
          { ref: 'what', label: 'What', fieldType: 'text' },
        ],
        slots: [
          { values: { date: '2026-10-03', what: 'Fruit' }, capacity: 2 },
          { values: { date: '2026-10-10', what: 'Crackers' }, capacity: null },
        ],
        groupBy: 'date',
      },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    expect(consume.mock.calls.at(-1)?.[1]).toMatchObject({ bucket: 'signup.create' });
    expect(consume.mock.calls.at(-1)?.[2]).toBe('org_1');
    const [, actor, ws, input, opts] = svc.createSignup.mock.calls[0] as [
      unknown,
      unknown,
      string,
      Record<string, unknown>,
      { template: { id: string; fields: unknown[]; slots: unknown[] } },
    ];
    expect(actor).toBe(ctx.actor);
    expect(ws).toBe('ws_1');
    expect(input).toEqual({
      title: 'Snack rota',
      description: '',
      settings: {},
    });
    expect(opts.template.id).toBe('mcp');
    expect(opts.template.fields).toHaveLength(2);
    expect(opts.template.slots).toHaveLength(2);
    // The slots come from a read of what was stored, not from the input.
    expect(svc.getSignupForOrganizer).toHaveBeenCalledWith(ctx.db, ctx.actor, 'sig_1');
    expect(r.structuredContent).toMatchObject({
      signup: { id: 'sig_1', status: 'draft' },
      fields: [
        { id: 'fld_1', ref: 'date' },
        { id: 'fld_2', ref: 'what' },
      ],
      links: { edit: 'e/sig_1', preview: 'v/sig_1', public: 'p/snack-rota' },
    });
    expect((r.structuredContent as { slots: unknown[] }).slots).toEqual(
      created.slots.map((s) => ({ ...s, filled: 0 })),
    );
    expect(r.structuredContent).not.toHaveProperty('summary');
  });

  // The signup exists by then, so an error would invite a retry that creates it twice.
  it.each([
    ['returns an error', () => Promise.resolve(err(serviceError('not_found', 'gone')))],
    ['throws', () => Promise.reject(new Error('connection lost'))],
  ])('still reports the create when reading it back %s', async (_how, readBack) => {
    svc.createSignup.mockResolvedValueOnce(ok(row));
    svc.getSignupForOrganizer.mockImplementationOnce(readBack);
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'x y',
        fields: [{ ref: 'a', label: 'A', fieldType: 'text' }],
        slots: [{ values: { a: 'x' } }],
      },
    });
    expect(r.isError).toBeFalsy();
    const body = r.structuredContent as { signup: { id: string }; links: unknown; note: string };
    expect(body.signup.id).toBe('sig_1');
    expect(body.links).toEqual({ edit: 'e/sig_1', preview: 'v/sig_1', public: 'p/snack-rota' });
    expect(body.note).toContain('get_signup');
    expect(body.note).toContain('do not create it again');
    expect(body).not.toHaveProperty('fields');
    expect(body).not.toHaveProperty('slots');
  });

  it('refuses a value that does not fit its field and creates nothing', async () => {
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Snack rota',
        fields: [{ ref: 'date', label: 'Date', fieldType: 'date' }],
        slots: [{ values: { date: 'next saturday' } }],
      },
    });
    expect(r.isError).toBe(true);
    const body = r.structuredContent as {
      error: { code: string; suggestion: string; details: { dropped: unknown } };
    };
    expect(body.error.code).toBe('invalid_input');
    expect(body.error.suggestion).toMatch(/date/i);
    expect(body.error.details.dropped).toBeTruthy();
    expect(svc.createSignup).not.toHaveBeenCalled();
  });

  it('stores a slot whose value is only spaces without that value, rather than refusing', async () => {
    svc.createSignup.mockResolvedValueOnce(ok(row));
    svc.getSignupForOrganizer.mockResolvedValueOnce(ok(created));
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Snack rota',
        fields: [{ ref: 'date', label: 'Date', fieldType: 'date' }],
        slots: [{ values: { date: '2026-10-03' } }, { values: { date: '  ' } }],
      },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    const [, , , , opts] = svc.createSignup.mock.calls[0] as [
      unknown,
      unknown,
      unknown,
      unknown,
      { template: { slots: Array<{ values: Record<string, unknown> }> } },
    ];
    expect(opts.template.slots.map((s) => s.values)).toEqual([{ date: '2026-10-03' }, {}]);
  });

  // Magic Compose cuts an over-long description down; the tool refuses it, so
  // the assistant can retry with a shorter one.
  it('refuses a description over its limit and creates nothing', async () => {
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Snack rota',
        description: 'x'.repeat(DESCRIPTION_MAX_LENGTH + 1),
        fields: [{ ref: 'a', label: 'A', fieldType: 'text' }],
        slots: [{ values: { a: 'x' } }],
      },
    });
    expect(r.isError).toBe(true);
    // The whole result, as the assistant reads it: no tool's input gets a
    // `details.reason` (those are the participant pages'), so it is what it
    // was before reasons existed, byte for byte.
    const error = {
      code: 'invalid_input',
      message: `String must contain at most ${DESCRIPTION_MAX_LENGTH} character(s)`,
      field: 'description',
      suggestion: 'Check the value of "description".',
    };
    expect(r.structuredContent).toEqual({ error });
    expect(r.content).toEqual([
      {
        type: 'text',
        text: `{"error":{"code":"invalid_input","message":"String must contain at most ${DESCRIPTION_MAX_LENGTH} character(s)","field":"description","suggestion":"Check the value of \\"description\\"."}}`,
      },
    ]);
    expect(svc.createSignup).not.toHaveBeenCalled();
  });

  it('checks the workspace role before spending create quota', async () => {
    const viewer = unitContext({
      actor: { ...ctx.actor, workspaceRoles: { ws_1: 'viewer' } },
      workspaces: [{ id: 'ws_1', slug: 'w', name: 'W', role: 'viewer' }],
    });
    const client = await connectTestClient(viewer, WRITE_TOOLS);
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'x y',
        fields: [{ ref: 'a', label: 'A', fieldType: 'text' }],
        slots: [{}],
      },
    });
    expect((r.structuredContent as { error: { code: string } }).error.code).toBe('forbidden');
    expect(consume).not.toHaveBeenCalled();
    expect(svc.createSignup).not.toHaveBeenCalled();
  });

  it('turns the rate limit into a tool error', async () => {
    consume.mockImplementationOnce(async () => {
      throw new ServiceException(
        serviceError('rate_limited', 'slow down', { details: { retryAfterSeconds: 30 } }),
      );
    });
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'x y',
        fields: [{ ref: 'a', label: 'A', fieldType: 'text' }],
        slots: [{}],
      },
    });
    expect(r.isError).toBe(true);
    expect((r.structuredContent as { error: { code: string } }).error.code).toBe('rate_limited');
    expect(svc.createSignup).not.toHaveBeenCalled();
  });
});

describe('create_signup and the signup’s language', () => {
  beforeEach(shipOnlyEnglish);

  afterEach(() => {
    instance.defaultLocale = undefined;
  });

  /** Creates a one-slot signup as `as`, and returns what createSignup was handed. */
  async function create(as: typeof ctx, locale?: unknown) {
    svc.createSignup.mockResolvedValueOnce(ok(row));
    svc.getSignupForOrganizer.mockResolvedValueOnce(ok(created));
    const client = await connectTestClient(as, WRITE_TOOLS);
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Snack rota',
        fields: [{ ref: 'what', label: 'What', fieldType: 'text' }],
        slots: [{ values: { what: 'Fruit' } }],
        ...(locale === undefined ? {} : { locale }),
      },
    });
    const call = svc.createSignup.mock.calls[0] as
      | [
          unknown,
          unknown,
          string,
          { settings: Record<string, unknown> },
          { organizer?: { locale: string | null } },
        ]
      | undefined;
    // createSignup is mocked, so work out what it would store: the language
    // sent (`api`), else the organizer's for new signups.
    const sent = call?.[3].settings;
    const organizer = call?.[4].organizer;
    const chosen = sent?.locale === undefined && organizer ? newSignupLocale(organizer) : null;
    return {
      r,
      organizer,
      settings: chosen ? { ...sent, locale: chosen.locale } : sent,
      localeSource: sent?.locale === undefined ? chosen?.source : 'api',
    };
  }

  it('offers locale on the tool, not on the draft Magic Compose shares, and lists what it takes', async () => {
    expect(FullDraftSchema.shape).not.toHaveProperty('locale');
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'create_signup');
    expect(tool?.inputSchema.properties?.locale).toEqual({
      type: 'string',
      description: `A language code, one of: ${SIGNUP_LANGUAGES}. Defaults to the organizer's language for new signups.`,
    });
    expect(tool?.inputSchema.required).not.toContain('locale');
    expect(tool?.description).toContain('locale sets the language');
    expect(tool?.description).toContain(`one of: ${SIGNUP_LANGUAGES}.`);
    // A fixed language, not one from the list the tool reads, so a tool that
    // listed the wrong languages fails here. Swedish has shipped, so this
    // stays right at the next launch.
    expect(tool?.description).toMatch(/\bsv\b/);
  });

  it('stores a language the assistant sends, as sent by the caller', async () => {
    const { r, settings, localeSource, organizer } = await create(
      unitContext({ locale: OTHER_LOCALE }),
      'en',
    );
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    expect(organizer).toEqual({ locale: OTHER_LOCALE });
    expect(settings).toEqual({ locale: 'en' });
    expect(localeSource).toBe('api');
  });

  it('shows the stored language in its result, as get_signup does', async () => {
    svc.createSignup.mockResolvedValueOnce(ok(row));
    svc.getSignupForOrganizer.mockResolvedValueOnce(
      ok({ ...created, settings: { ...created.settings, locale: 'en' } }),
    );
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const r = await client.callTool({
      name: 'create_signup',
      arguments: {
        title: 'Snack rota',
        fields: [{ ref: 'what', label: 'What', fieldType: 'text' }],
        slots: [{ values: { what: 'Fruit' } }],
        locale: 'en',
      },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    expect(
      (r.structuredContent as { signup: { settings: Record<string, unknown> } }).signup.settings,
    ).toMatchObject({ locale: 'en' });
  });

  it('stores none without one while only English has shipped, whatever the organizer saved', async () => {
    for (const saved of [OTHER_LOCALE, 'en', null]) {
      svc.createSignup.mockClear();
      const { r, settings, localeSource } = await create(unitContext({ locale: saved }));
      expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
      expect(settings, String(saved)).toEqual({});
      expect(localeSource, String(saved)).toBeUndefined();
    }
  });

  describe(`once ${OTHER_LANGUAGE} has shipped to participants`, () => {
    beforeEach(() => ship('participant', ['en', OTHER_LOCALE]));

    it('takes the organizer’s saved language without one', async () => {
      instance.defaultLocale = 'en';
      const { settings, localeSource } = await create(unitContext({ locale: OTHER_LOCALE }));
      expect(settings).toEqual({ locale: OTHER_LOCALE });
      expect(localeSource).toBe('setting');
    });

    it('takes the instance default when the organizer saved none', async () => {
      instance.defaultLocale = OTHER_LOCALE;
      const { settings, localeSource } = await create(unitContext({ locale: null }));
      expect(settings).toEqual({ locale: OTHER_LOCALE });
      expect(localeSource).toBe('instance');
    });

    // An assistant has no browser of the organizer's to ask.
    it('falls back to English, never asking a browser, when no step names one', async () => {
      const { settings, localeSource } = await create(unitContext({ locale: null }));
      expect(settings).toEqual({ locale: 'en' });
      expect(localeSource).toBe('default');
    });

    it('stores the one the assistant sends over the organizer’s', async () => {
      const { settings, localeSource } = await create(unitContext({ locale: OTHER_LOCALE }), 'en');
      expect(settings).toEqual({ locale: 'en' });
      expect(localeSource).toBe('api');
    });
  });

  it.each([OTHER_LOCALE, 'xx', '', 'EN'])(
    'refuses %j, naming the languages that have shipped, before charging or creating anything',
    async (locale) => {
      const { r } = await create(ctx, locale);
      expect(r.isError).toBe(true);
      expect(r.structuredContent).toEqual({
        error: {
          code: 'invalid_input',
          message: 'locale must be a language OpenSignup offers for signups',
          field: 'locale',
          received: locale,
          suggestion: 'leave it out, or use one of: en',
        },
      });
      expect(consume).not.toHaveBeenCalled();
      expect(svc.createSignup).not.toHaveBeenCalled();
    },
  );
});

describe('copy_signup', () => {
  const copyRow = signupRow({ id: 'sig_2', slug: 'snack-rota-2', title: 'Snack rota — autumn' });

  it('hands the copy to the service without the id, charges nothing itself, and reads it back', async () => {
    svc.copySignup.mockResolvedValueOnce(ok(copyRow));
    svc.getSignupForOrganizer.mockResolvedValueOnce(ok({ ...created, ...copyRow }));
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const r = await client.callTool({
      name: 'copy_signup',
      arguments: { signupId: 'sig_1', title: '  Snack rota — autumn ', firstDate: '2026-09-05' },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    // The title as its schema leaves it, trimmed; the service parses it again.
    expect(svc.copySignup).toHaveBeenCalledWith(ctx.db, ctx.actor, 'sig_1', {
      title: 'Snack rota — autumn',
      firstDate: '2026-09-05',
    });
    // The service charges the create quota, after its own checks.
    expect(consume).not.toHaveBeenCalled();
    expect(svc.getSignupForOrganizer).toHaveBeenCalledWith(ctx.db, ctx.actor, 'sig_2');
    expect(r.structuredContent).toMatchObject({
      signup: { id: 'sig_2', title: 'Snack rota — autumn', status: 'draft' },
      fields: [
        { id: 'fld_1', ref: 'date' },
        { id: 'fld_2', ref: 'what' },
      ],
      links: { edit: 'e/sig_2', preview: 'v/sig_2', public: 'p/snack-rota-2' },
    });
    expect((r.structuredContent as { slots: unknown[] }).slots).toEqual(
      created.slots.map((s) => ({ ...s, filled: 0 })),
    );
  });

  it('sends only the id when nothing else is given', async () => {
    svc.copySignup.mockResolvedValueOnce(ok(copyRow));
    svc.getSignupForOrganizer.mockResolvedValueOnce(ok({ ...created, ...copyRow }));
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    await client.callTool({ name: 'copy_signup', arguments: { signupId: 'sig_1' } });
    expect(svc.copySignup).toHaveBeenCalledWith(ctx.db, ctx.actor, 'sig_1', {});
  });

  // The copy exists by then, so an error would invite a retry that copies it twice.
  it.each([
    ['returns an error', () => Promise.resolve(err(serviceError('not_found', 'gone')))],
    ['throws', () => Promise.reject(new Error('connection lost'))],
  ])('still reports the copy when reading it back %s', async (_how, readBack) => {
    svc.copySignup.mockResolvedValueOnce(ok(copyRow));
    svc.getSignupForOrganizer.mockImplementationOnce(readBack);
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const r = await client.callTool({ name: 'copy_signup', arguments: { signupId: 'sig_1' } });
    expect(r.isError).toBeFalsy();
    const body = r.structuredContent as { signup: { id: string }; links: unknown; note: string };
    expect(body.signup.id).toBe('sig_2');
    expect(body.links).toEqual({ edit: 'e/sig_2', preview: 'v/sig_2', public: 'p/snack-rota-2' });
    expect(body.note).toMatch(/^Copied, but/);
    expect(body.note).toContain('get_signup');
    expect(body.note).toContain('do not copy it again');
    expect(body).not.toHaveProperty('fields');
    expect(body).not.toHaveProperty('slots');
  });

  it('refuses a title too short with the reason the service gives, before calling it', async () => {
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const r = await client.callTool({
      name: 'copy_signup',
      arguments: { signupId: 'sig_1', title: ' a ' },
    });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({
      error: { code: 'invalid_input', field: 'title', details: { reason: 'title_too_short' } },
    });
    expect(svc.copySignup).not.toHaveBeenCalled();
  });

  it('refuses a key it doesn’t take, such as a workspace, rather than ignoring it', async () => {
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const r = await client.callTool({
      name: 'copy_signup',
      arguments: { signupId: 'sig_1', workspaceId: 'ws_2' },
    });
    expect(r.isError).toBe(true);
    expect((r.structuredContent as { error: { code: string } }).error.code).toBe('invalid_input');
    expect(svc.copySignup).not.toHaveBeenCalled();
  });

  it.each([
    [
      'refusal it returns',
      () =>
        Promise.resolve(
          err(
            serviceError('invalid_input', 'firstDate must be a date in 1900 or later', {
              field: 'firstDate',
              details: { reason: 'date_too_early' },
            }),
          ),
        ),
      'invalid_input',
    ],
    [
      'refusal its guard throws',
      () => Promise.reject(new ServiceException(serviceError('forbidden', 'viewer'))),
      'forbidden',
    ],
  ])('passes on the service’s %s, and reads nothing back', async (_how, refuse, code) => {
    svc.copySignup.mockImplementationOnce(refuse);
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const r = await client.callTool({
      name: 'copy_signup',
      arguments: { signupId: 'sig_1', firstDate: '1850-01-01' },
    });
    expect(r.isError).toBe(true);
    expect((r.structuredContent as { error: { code: string } }).error.code).toBe(code);
    expect(svc.getSignupForOrganizer).not.toHaveBeenCalled();
  });

  it('says what it copies, what it never copies, and how the dates move', () => {
    const text = copySignupTool.description;
    expect(text).toMatch(/Who signed up is never copied/);
    expect(text).toMatch(/same whole number of days/);
    expect(text).toContain('draft');
    expect(text).toContain('links.public');
    expect(text).toMatch(/note instead of fields and slots/);
    expect(copySignupTool.annotations).toEqual({ readOnlyHint: false, destructiveHint: false });
  });
});

describe('update_signup', () => {
  it('hands sparse settings to the service to merge', async () => {
    svc.updateSignup.mockResolvedValueOnce(
      ok({ ...row, settings: { ...row.settings, sendReminders: false } }),
    );
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const r = await client.callTool({
      name: 'update_signup',
      arguments: {
        signupId: 'sig_1',
        settings: { sendReminders: false, lockoutHoursBeforeSlot: 2 },
      },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    expect(svc.getSignupForOrganizer).not.toHaveBeenCalled();
    expect(svc.updateSignup).toHaveBeenCalledWith(ctx.db, ctx.actor, 'sig_1', {
      settings: { sendReminders: false, lockoutHoursBeforeSlot: 2 },
    });
    // The stored row carries allowNotes, which nothing reads, so it is not shown.
    expect((r.structuredContent as { signup: { settings: unknown } }).signup.settings).toEqual({
      groupByFieldRefs: ['date'],
      sendReminders: false,
    });
  });

  it('offers requireEmail, passes it through and shows it back', async () => {
    svc.updateSignup.mockResolvedValueOnce(
      ok({ ...row, settings: { ...row.settings, requireEmail: false } }),
    );
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'update_signup');
    const settings = tool?.inputSchema.properties?.settings as
      | { properties?: Record<string, unknown> }
      | undefined;
    expect(settings?.properties).toHaveProperty('requireEmail');
    expect(tool?.description).toContain('settings.requireEmail');
    expect(tool?.description).not.toContain('make the email address optional');

    const r = await client.callTool({
      name: 'update_signup',
      arguments: { signupId: 'sig_1', settings: { requireEmail: false } },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    expect(svc.updateSignup).toHaveBeenCalledWith(ctx.db, ctx.actor, 'sig_1', {
      settings: { requireEmail: false },
    });
    expect((r.structuredContent as { signup: { settings: unknown } }).signup.settings).toEqual({
      groupByFieldRefs: ['date'],
      sendReminders: true,
      requireEmail: false,
    });
  });

  it('passes showNamesAndNotes through and shows it back', async () => {
    svc.updateSignup.mockResolvedValueOnce(
      ok({ ...row, settings: { ...row.settings, showNamesAndNotes: true } }),
    );
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'update_signup');
    const settings = tool?.inputSchema.properties?.settings as
      | { properties?: Record<string, { type?: unknown }> }
      | undefined;
    expect(settings?.properties?.showNamesAndNotes?.type).toBe('boolean');
    expect(tool?.description).toContain('settings.showNamesAndNotes');

    const r = await client.callTool({
      name: 'update_signup',
      arguments: { signupId: 'sig_1', settings: { showNamesAndNotes: true } },
    });
    expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
    expect(svc.updateSignup).toHaveBeenCalledWith(ctx.db, ctx.actor, 'sig_1', {
      settings: { showNamesAndNotes: true },
    });
    expect(
      (r.structuredContent as { signup: { settings: Record<string, unknown> } }).signup.settings
        .showNamesAndNotes,
    ).toBe(true);
  });

  // A client that fills in advertised defaults would otherwise send them with
  // every change: requireEmail: true would make the email required again, and
  // description: '' and tags: [] would wipe the organizer's own.
  it('advertises no default for any input, top-level or setting', async () => {
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'update_signup');
    const properties = (tool?.inputSchema.properties ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
    const settings = properties.settings as
      | { properties?: Record<string, Record<string, unknown>> }
      | undefined;
    expect(Object.keys(properties)).toEqual(expect.arrayContaining(['description', 'tags']));
    expect(Object.keys(settings?.properties ?? {})).toContain('requireEmail');
    for (const [key, schema] of Object.entries(properties)) {
      expect(schema, key).not.toHaveProperty('default');
    }
    for (const [key, schema] of Object.entries(settings?.properties ?? {})) {
      expect(schema, `settings.${key}`).not.toHaveProperty('default');
    }
  });

  // Nothing reads these, so accepting one would report a change participants never see.
  it.each([
    ['maxSpotsPerParticipant', 2],
    ['allowNotes', false],
    ['showWhoSignedUp', false],
    ['confirmationMessage', 'See you there'],
    ['confirmationMessage', null],
  ] as const)('refuses %s: %j, which nothing reads', async (key, value) => {
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'update_signup');
    const settings = tool?.inputSchema.properties?.settings as
      | { properties?: Record<string, unknown> }
      | undefined;
    expect(settings?.properties).toHaveProperty('sendReminders');
    expect(settings?.properties).not.toHaveProperty(key);
    expect(tool?.description).not.toContain(key);

    const r = await client.callTool({
      name: 'update_signup',
      arguments: { signupId: 'sig_1', settings: { sendReminders: false, [key]: value } },
    });
    expect(r.isError).toBe(true);
    expect(
      (r.structuredContent as { error: { code: string; field?: string } }).error,
    ).toMatchObject({
      code: 'invalid_input',
      field: 'settings',
    });
    expect(svc.updateSignup).not.toHaveBeenCalled();
  });

  it('offers locale, listing the languages it takes', async () => {
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'update_signup');
    const settings = tool?.inputSchema.properties?.settings as
      | { properties?: Record<string, { type?: unknown; description?: string }> }
      | undefined;
    expect(settings?.properties?.locale?.type).toEqual(['string', 'null']);
    expect(settings?.properties?.locale?.description).toContain(
      `as a language code, one of: ${SIGNUP_LANGUAGES}.`,
    );
    expect(settings?.properties?.locale?.description).toContain('null removes it');
    // A fixed language, as in create_signup's test above.
    expect(settings?.properties?.locale?.description).toMatch(/\bsv\b/);
  });

  // updateSignup refuses one that hasn't shipped, with the REST API's message
  // (tools.db.test.ts), and clears it on null. The stored schema would read a
  // long string or null as no language at all, which updateSignup would then
  // take as a change that clears it, so the tool hands it over as sent.
  it.each(['en', OTHER_LOCALE, 'xx', '', 'x'.repeat(36), null])(
    'passes locale %j to the service as sent, and shows the stored one back',
    async (locale) => {
      svc.updateSignup.mockResolvedValueOnce(
        ok({ ...row, settings: { ...row.settings, locale: 'en' } }),
      );
      const client = await connectTestClient(ctx, WRITE_TOOLS);
      const r = await client.callTool({
        name: 'update_signup',
        arguments: { signupId: 'sig_1', settings: { locale } },
      });
      expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
      expect(svc.updateSignup).toHaveBeenCalledWith(ctx.db, ctx.actor, 'sig_1', {
        settings: { locale },
      });
      expect(
        (r.structuredContent as { signup: { settings: Record<string, unknown> } }).signup.settings,
      ).toMatchObject({ locale: 'en' });
    },
  );

  it('refuses a locale that is not a string', async () => {
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const r = await client.callTool({
      name: 'update_signup',
      arguments: { signupId: 'sig_1', settings: { locale: 5 } },
    });
    expect(r.isError).toBe(true);
    expect(
      (r.structuredContent as { error: { code: string; field?: string } }).error,
    ).toMatchObject({ code: 'invalid_input', field: 'settings.locale' });
    expect(svc.updateSignup).not.toHaveBeenCalled();
  });

  it('passes plain fields through and lets closesAt be cleared with null', async () => {
    svc.updateSignup.mockResolvedValueOnce(ok({ ...row, title: 'New' }));
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    await client.callTool({
      name: 'update_signup',
      arguments: { signupId: 'sig_1', title: 'New', description: 'Desc', closesAt: null },
    });
    expect(svc.updateSignup).toHaveBeenCalledWith(ctx.db, ctx.actor, 'sig_1', {
      title: 'New',
      description: 'Desc',
      closesAt: null,
    });
  });

  it('does not offer visibility, which nothing reads', async () => {
    svc.updateSignup.mockResolvedValueOnce(ok(row));
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'update_signup');
    expect(tool?.inputSchema.properties).not.toHaveProperty('visibility');
    expect(tool?.description).not.toContain('visibility');
    expect(tool?.description).not.toContain('public or unlisted');

    await client.callTool({
      name: 'update_signup',
      arguments: { signupId: 'sig_1', title: 'New', visibility: 'public' },
    });
    expect(svc.updateSignup).toHaveBeenCalledWith(ctx.db, ctx.actor, 'sig_1', { title: 'New' });
  });
});

describe('status tools', () => {
  it.each([
    ['publish_signup', 'publishSignup'],
    ['close_signup', 'closeSignup'],
    ['reopen_signup', 'reopenSignup'],
    ['archive_signup', 'archiveSignup'],
    ['delete_signup', 'deleteSignup'],
  ] as const)('%s calls %s with the id', async (tool, fn) => {
    svc[fn].mockResolvedValueOnce(ok(row));
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const r = await client.callTool({ name: tool, arguments: { signupId: 'sig_1' } });
    expect(r.isError).toBeFalsy();
    expect(svc[fn]).toHaveBeenCalledWith(ctx.db, ctx.actor, 'sig_1');
  });

  it('says what each link is for before and after publishing', () => {
    expect(createSignupTool.description).toContain('links.edit');
    expect(createSignupTool.description).toContain('links.preview');
    expect(createSignupTool.description).toContain('links.public');
    expect(createSignupTool.description).toMatch(/slot.*\bid\b/);
    expect(publishSignupTool.description).toContain('links.public');
  });

  it('says what a create_signup result without fields and slots means', () => {
    expect(createSignupTool.description).toMatch(/note instead of fields and slots/);
    expect(createSignupTool.description).toContain('was still created');
    expect(createSignupTool.description).toContain('get_signup with its id');
  });

  it('tells a client reading only the tool list to trust deleted over status', () => {
    // Some clients drop the server instructions, so the description has to stand alone.
    expect(deleteSignupTool.description).toContain('deletedAt');
    expect(deleteSignupTool.description).toMatch(/leaves the signup status as it was/);
    expect(deleteSignupTool.description).toMatch(/not status/);
  });

  it('delete_signup returns the signup with an explicit deleted flag', async () => {
    const deletedAt = new Date('2026-09-20T00:00:00.000Z');
    svc.deleteSignup.mockResolvedValueOnce(ok({ ...row, deletedAt }));
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const r = await client.callTool({ name: 'delete_signup', arguments: { signupId: 'sig_1' } });
    expect(r.structuredContent).toEqual({
      signup: expect.objectContaining({ id: 'sig_1', status: 'draft' }),
      deleted: true,
      deletedAt: '2026-09-20T00:00:00.000Z',
    });
    expect((r.structuredContent as { signup: Record<string, unknown> }).signup).not.toHaveProperty(
      'links',
    );
  });

  it('a wrong-state transition surfaces the conflict with its suggestion', async () => {
    svc.publishSignup.mockResolvedValueOnce(
      err(
        serviceError('conflict', 'signup is open', {
          field: 'status',
          received: 'open',
          expected: 'draft',
          suggestion: 'it is already published',
        }),
      ),
    );
    const client = await connectTestClient(ctx, WRITE_TOOLS);
    const r = await client.callTool({ name: 'publish_signup', arguments: { signupId: 'sig_1' } });
    expect(r.structuredContent).toEqual({
      error: {
        code: 'conflict',
        message: 'signup is open',
        field: 'status',
        received: 'open',
        expected: 'draft',
        suggestion: 'it is already published',
      },
    });
  });
});
