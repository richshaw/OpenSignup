import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CATALOG_LOCALES } from '@/i18n/config';
import { OTHER_LOCALE, withRegion } from '@/i18n/testing/locales';
import { magicComposeEnabled, organizerEmailOn, parseEnv, resetEnvCache } from './env';
import { ORGANIZER_EMAIL_KINDS } from './organizer-emails';

/**
 * Minimal dotenv reader — enough for `.env.example`, which uses only bare
 * `KEY=value` lines, `#` comments, and one double-quoted value. Deliberately
 * not the dotenv package: the point is to read the file exactly as shipped,
 * and a dependency that silently drops empty keys would defeat the test.
 */
function parseDotenv(contents: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of contents.split('\n')) {
    const match = /^\s*([A-Z0-9_]+)\s*=(.*)$/.exec(line);
    if (!match) continue;
    const [, key, rawValue] = match as unknown as [string, string, string];
    const value = rawValue.trim();
    out[key] =
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
        ? value.slice(1, -1)
        : value;
  }
  return out;
}

const base = {
  DATABASE_URL: 'postgres://x',
  AUTH_SECRET: 'x'.repeat(32),
  AUTH_URL: 'http://localhost:3000',
  EMAIL_FROM: 'test@example.com',
};

const smtpBase = {
  ...base,
  EMAIL_TRANSPORT: 'smtp',
  SMTP_HOST: 'smtp.example.com',
  SMTP_PORT: '587',
};

describe('parseEnv', () => {
  it('accepts a minimum valid config', () => {
    const env = parseEnv(base);
    expect(env.DATABASE_URL).toBe('postgres://x');
    expect(env.EMAIL_TRANSPORT).toBe('console');
    expect(env.NODE_ENV).toBe('development');
  });

  it('requires DATABASE_URL', () => {
    const { DATABASE_URL: _omit, ...rest } = base;
    expect(() => parseEnv(rest)).toThrow(/DATABASE_URL/);
  });

  it('requires AUTH_SECRET to be at least 32 characters', () => {
    expect(() => parseEnv({ ...base, AUTH_SECRET: 'short' })).toThrow(/AUTH_SECRET/);
  });

  it('requires AUTH_URL to be a valid URL', () => {
    expect(() => parseEnv({ ...base, AUTH_URL: 'not-a-url' })).toThrow(/AUTH_URL/);
  });

  it('requires RESEND_API_KEY when transport=resend', () => {
    expect(() => parseEnv({ ...base, EMAIL_TRANSPORT: 'resend' })).toThrow(/RESEND_API_KEY/);
  });

  it('accepts resend with key', () => {
    const env = parseEnv({ ...base, EMAIL_TRANSPORT: 'resend', RESEND_API_KEY: 're_abc' });
    expect(env.EMAIL_TRANSPORT).toBe('resend');
  });

  it('requires SMTP_HOST and SMTP_PORT when transport=smtp', () => {
    expect(() => parseEnv({ ...base, EMAIL_TRANSPORT: 'smtp' })).toThrow(/SMTP_HOST/);
  });

  it('accepts smtp with host and port', () => {
    const env = parseEnv(smtpBase);
    expect(env.EMAIL_TRANSPORT).toBe('smtp');
    expect(env.SMTP_PORT).toBe(587);
  });

  it.each([
    ['SMTP_USER', 'SMTP_PASSWORD'],
    ['SMTP_PASSWORD', 'SMTP_USER'],
  ] as const)('rejects smtp with %s but no %s', (provided, missing) => {
    expect(() => parseEnv({ ...smtpBase, [provided]: 'credential' })).toThrow(
      new RegExp(`- ${missing}: `),
    );
  });

  const blanks = ['', '   ', '\t\n', '\u00a0', '\u200b', '\ufeff'];

  it.each(blanks)('treats a blank SMTP_PASSWORD (%j) as unset', (password) => {
    expect(() => parseEnv({ ...smtpBase, SMTP_USER: 'user', SMTP_PASSWORD: password })).toThrow(
      /- SMTP_PASSWORD: /,
    );
  });

  it.each(blanks)('treats a blank SMTP_USER (%j) as unset', (user) => {
    expect(() => parseEnv({ ...smtpBase, SMTP_USER: user, SMTP_PASSWORD: 'password' })).toThrow(
      /- SMTP_USER: /,
    );
  });

  it.each([
    ['a blank SMTP_PASSWORD with no SMTP_USER', { SMTP_PASSWORD: '   ' }],
    ['a blank SMTP_USER with no SMTP_PASSWORD', { SMTP_USER: '   ' }],
    ['both SMTP credentials blank', { SMTP_USER: '   ', SMTP_PASSWORD: '\t' }],
  ])('accepts %s as both unset', (_, credentials) => {
    const env = parseEnv({ ...smtpBase, ...credentials });
    expect(env.SMTP_USER).toBeUndefined();
    expect(env.SMTP_PASSWORD).toBeUndefined();
  });

  it('accepts a complete SMTP credential pair', () => {
    const env = parseEnv({ ...smtpBase, SMTP_USER: 'user', SMTP_PASSWORD: 'password' });
    expect(env.SMTP_USER).toBe('user');
    expect(env.SMTP_PASSWORD).toBe('password');
  });

  it('says when the credential it reports missing is only whitespace', () => {
    expect(() => parseEnv({ ...smtpBase, SMTP_USER: '   ', SMTP_PASSWORD: 'password' })).toThrow(
      '- SMTP_USER: SMTP_USER and SMTP_PASSWORD must be set together (or both unset). ' +
        'Its value is only whitespace, which counts as unset.',
    );
  });

  it('preserves whitespace around a nonblank SMTP password', () => {
    const env = parseEnv({ ...smtpBase, SMTP_USER: 'user', SMTP_PASSWORD: ' password ' });
    expect(env.SMTP_PASSWORD).toBe(' password ');
  });

  it('trims whitespace around a nonblank SMTP user', () => {
    const env = parseEnv({ ...smtpBase, SMTP_USER: ' user@example.com\n', SMTP_PASSWORD: 'pw' });
    expect(env.SMTP_USER).toBe('user@example.com');
  });

  it('does not require an SMTP credential pair for another transport', () => {
    expect(() => parseEnv({ ...base, SMTP_USER: 'user' })).not.toThrow();
  });

  // Both go through booleanFlag in ./zod-env.
  describe.each(['SMTP_SECURE', 'SMTP_REQUIRE_TLS'] as const)('%s', (key) => {
    it.each([
      ['true', true],
      ['false', false],
      [undefined, undefined],
      ['', undefined],
      ['  ', undefined],
    ])('reads %j as %s', (value, expected) => {
      const env = parseEnv(value === undefined ? smtpBase : { ...smtpBase, [key]: value });
      expect(env[key]).toBe(expected);
    });

    it('rejects a value that is neither true nor false', () => {
      // A typo such as "no" must not quietly pick either behaviour.
      expect(() => parseEnv({ ...smtpBase, [key]: 'no' })).toThrow(new RegExp(`- ${key}: `));
    });
  });

  it('defaults AUTH_MAGIC_LINK_MAX_AGE_MINUTES to 60', () => {
    const env = parseEnv(base);
    expect(env.AUTH_MAGIC_LINK_MAX_AGE_MINUTES).toBe(60);
  });

  it('treats empty-string values as unset', () => {
    // `cp .env.example .env.local` leaves every optional var as a bare `FOO=`,
    // which dotenv loads as ''. Those must behave as if absent.
    const env = parseEnv({
      ...base,
      LLM_BASE_URL: '',
      LLM_API_KEY: '',
      LLM_MODEL: '',
      LLM_TIMEOUT_MS: '',
      RESEND_API_KEY: '',
      SMTP_HOST: '',
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
    });
    expect(env.LLM_BASE_URL).toBeUndefined();
    expect(env.RESEND_API_KEY).toBeUndefined();
    // Defaults still apply rather than being overridden by ''.
    expect(env.LLM_TIMEOUT_MS).toBe(180_000);
  });

  it.each([
    ['SMTP_HOST', { ...smtpBase, SMTP_HOST: '  ' }],
    ['RESEND_API_KEY', { ...base, EMAIL_TRANSPORT: 'resend', RESEND_API_KEY: '  ' }],
    ['GOOGLE_CLIENT_ID', { ...base, GOOGLE_CLIENT_ID: '  ', GOOGLE_CLIENT_SECRET: 'secret' }],
    ['LLM_MODEL', { ...base, LLM_BASE_URL: 'https://llm.example.com/v1', LLM_MODEL: '\n' }],
  ])('treats a whitespace-only %s as unset', (key, raw) => {
    expect(() => parseEnv(raw)).toThrow(
      new RegExp(`- ${key}: .*Its value is only whitespace, which counts as unset\\.`),
    );
  });

  it.each([
    ['EMAIL_TRANSPORT', /EMAIL_TRANSPORT/],
    ['NEXT_PUBLIC_APP_URL', /NEXT_PUBLIC_APP_URL/],
    ['NODE_ENV', /NODE_ENV/],
    ['AUTH_MAGIC_LINK_MAX_AGE_MINUTES', /AUTH_MAGIC_LINK_MAX_AGE_MINUTES/],
  ])('rejects an emptied %s rather than silently applying its default', (key, matcher) => {
    // These defaults are development values. Swallowing `FOO=` in production
    // would mean: every email routed to the log with nobody able to sign in
    // (EMAIL_TRANSPORT), localhost links in outgoing mail (NEXT_PUBLIC_APP_URL),
    // and magic-link tokens written to the log (NODE_ENV). Each has to stay a
    // loud boot failure, not a quiet fallback.
    expect(() => parseEnv({ ...base, [key]: '' })).toThrow(matcher);
    expect(() => parseEnv({ ...base, [key]: '  ' })).toThrow(matcher);
    expect(() => parseEnv({ ...base, [key]: '  ' })).not.toThrow(/only whitespace/);
  });

  it('still applies the default for an emptied var on the exemption list', () => {
    // `.env.example` ships `LLM_TIMEOUT_MS=` bare and its default is the real
    // value rather than a dev stand-in, so this one is deliberately exempt.
    expect(parseEnv({ ...base, LLM_TIMEOUT_MS: '' }).LLM_TIMEOUT_MS).toBe(180_000);
  });

  it('parses .env.example as shipped', () => {
    // The setup this PR exists for: `cp .env.example .env.local`. Reading the
    // real file keeps the exemption list honest — adding a bare `FOO=` line for
    // a `.default()` var fails here instead of on a contributor's first run.
    const raw = readFileSync(resolve(import.meta.dirname, '../../.env.example'), 'utf8');
    expect(() => parseEnv(parseDotenv(raw))).not.toThrow();
  });

  it('still rejects a required var that is present but empty', () => {
    expect(() => parseEnv({ ...base, DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
  });

  it('keeps the tailored message when a required var is emptied, not a bare "Required"', () => {
    // Stripping empties makes an emptied var reach the schema as absent, so the
    // per-field message has to cover the missing case too or the operator gets
    // an unhelpful "DATABASE_URL: Required".
    for (const key of ['DATABASE_URL', 'AUTH_SECRET', 'AUTH_URL', 'EMAIL_FROM'] as const) {
      expect(() => parseEnv({ ...base, [key]: '' })).toThrow(`${key} is required`);
      expect(() => parseEnv({ ...base, [key]: ' '.repeat(40) })).toThrow(`${key} is required`);
      const { [key]: _omitted, ...without } = base;
      expect(() => parseEnv(without)).toThrow(`${key} is required`);
    }
  });

  it('coerces AUTH_MAGIC_LINK_MAX_AGE_MINUTES from a string', () => {
    const env = parseEnv({ ...base, AUTH_MAGIC_LINK_MAX_AGE_MINUTES: '15' });
    expect(env.AUTH_MAGIC_LINK_MAX_AGE_MINUTES).toBe(15);
  });

  it('rejects AUTH_MAGIC_LINK_MAX_AGE_MINUTES below 1', () => {
    expect(() => parseEnv({ ...base, AUTH_MAGIC_LINK_MAX_AGE_MINUTES: '0' })).toThrow(
      /AUTH_MAGIC_LINK_MAX_AGE_MINUTES/,
    );
  });

  it('rejects AUTH_MAGIC_LINK_MAX_AGE_MINUTES above 10080', () => {
    expect(() => parseEnv({ ...base, AUTH_MAGIC_LINK_MAX_AGE_MINUTES: '20000' })).toThrow(
      /AUTH_MAGIC_LINK_MAX_AGE_MINUTES/,
    );
  });

  it('rejects LLM_BASE_URL without LLM_MODEL', () => {
    expect(() => parseEnv({ ...base, LLM_BASE_URL: 'https://api.openai.com/v1' })).toThrow(
      /LLM_MODEL/,
    );
  });

  it('rejects LLM_MODEL without LLM_BASE_URL', () => {
    expect(() => parseEnv({ ...base, LLM_MODEL: 'gpt-4o-mini' })).toThrow(/LLM_BASE_URL/);
  });

  it('accepts LLM_BASE_URL + LLM_MODEL together', () => {
    const env = parseEnv({
      ...base,
      LLM_BASE_URL: 'https://api.openai.com/v1',
      LLM_MODEL: 'gpt-4o-mini',
    });
    expect(env.LLM_BASE_URL).toBe('https://api.openai.com/v1');
    expect(env.LLM_MODEL).toBe('gpt-4o-mini');
    expect(env.LLM_API_KEY).toBeUndefined();
  });

  it('rejects GOOGLE_CLIENT_ID without GOOGLE_CLIENT_SECRET', () => {
    expect(() => parseEnv({ ...base, GOOGLE_CLIENT_ID: 'id' })).toThrow(/GOOGLE_CLIENT_SECRET/);
  });

  it('rejects GOOGLE_CLIENT_SECRET without GOOGLE_CLIENT_ID', () => {
    expect(() => parseEnv({ ...base, GOOGLE_CLIENT_SECRET: 'secret' })).toThrow(/GOOGLE_CLIENT_ID/);
  });

  describe('DEFAULT_LOCALE', () => {
    it('is unset when absent or blank, so each organizer keeps their own language', () => {
      expect(parseEnv(base).DEFAULT_LOCALE).toBeUndefined();
      expect(parseEnv({ ...base, DEFAULT_LOCALE: '' }).DEFAULT_LOCALE).toBeUndefined();
      expect(parseEnv({ ...base, DEFAULT_LOCALE: '  ' }).DEFAULT_LOCALE).toBeUndefined();
    });

    // Each language with a catalog, shipped or not: `resolveLocale` keeps every
    // audience in English until it ships.
    it.each(CATALOG_LOCALES)('takes a language OpenSignup has a catalog for: %j', (value) => {
      expect(parseEnv({ ...base, DEFAULT_LOCALE: value }).DEFAULT_LOCALE).toBe(value);
    });

    // A typo fails at startup like any other bad setting, rather than leaving
    // the instance in a language nobody chose.
    it.each(['english', 'EN', 'en-GB', withRegion(OTHER_LOCALE), 'xx'])('refuses %j', (value) => {
      expect(() => parseEnv({ ...base, DEFAULT_LOCALE: value })).toThrow(/- DEFAULT_LOCALE: /);
    });
  });

  describe('ORGANIZER_EMAILS', () => {
    const parse = (value?: string) =>
      parseEnv(value === undefined ? base : { ...base, ORGANIZER_EMAILS: value }).ORGANIZER_EMAILS;

    // On by default: an instance turns an organizer email off by leaving it
    // out, not on by adding it.
    it('sends every organizer email when unset', () => {
      expect(parse()).toEqual([...ORGANIZER_EMAIL_KINDS]);
    });

    // As for every setting with no default: a bare `ORGANIZER_EMAILS=` is
    // the placeholder left unfilled, not a list naming nothing.
    it.each(['', '   ', '\t\n', '​'])('reads a blank value (%j) as unset', (value) => {
      expect(parse(value)).toEqual([...ORGANIZER_EMAIL_KINDS]);
    });

    it('sends none for none', () => {
      expect(parse('none')).toEqual([]);
      expect(parse(' none ')).toEqual([]);
    });

    it.each(ORGANIZER_EMAIL_KINDS)('takes %j alone', (kind) => {
      expect(parse(kind)).toEqual([kind]);
    });

    it('takes the whole list, with spaces around entries and in any order', () => {
      const list = [...ORGANIZER_EMAIL_KINDS].reverse().join(' , ');
      expect(parse(` ${list} `)).toEqual([...ORGANIZER_EMAIL_KINDS]);
    });

    it('reads an email named twice once', () => {
      expect(parse('draft,draft')).toEqual(['draft']);
    });

    // The three emails by name, so a new kind, or one dropped, fails here as
    // well as in the tests above that read the list.
    it('sends the draft, unseen and ended emails when unset', () => {
      expect(parse()).toEqual(['draft', 'unseen', 'ended']);
    });

    it('takes unseen alone', () => {
      expect(parse('unseen')).toEqual(['unseen']);
    });

    it('takes ended alone', () => {
      expect(parse('ended')).toEqual(['ended']);
    });

    it.each(['draft,ended', 'ended,draft', ' ended , draft '])(
      'reads %j as the two emails it names, in the order of ORGANIZER_EMAIL_KINDS',
      (value) => {
        expect(parse(value)).toEqual(['draft', 'ended']);
      },
    );

    it.each([
      ['unseen,draft', ['draft', 'unseen']],
      ['ended , unseen', ['unseen', 'ended']],
      ['ended,draft,unseen', ['draft', 'unseen', 'ended']],
    ])('reads %j as the emails it names, in the order of ORGANIZER_EMAIL_KINDS', (value, kinds) => {
      expect(parse(value)).toEqual(kinds);
    });

    // A typo stops the app like any other bad setting, rather than quietly
    // sending, or not sending, an email nobody chose.
    it.each(['drafts', 'DRAFT', 'None', 'all', 'draft;none', 'draft nudge'])(
      'refuses %j',
      (value) => {
        expect(() => parse(value)).toThrow(/- ORGANIZER_EMAILS: /);
      },
    );

    it('names the emails it takes in the error', () => {
      expect(() => parse('drafts')).toThrow(
        `- ORGANIZER_EMAILS: "drafts" isn't an organizer email. ` +
          `Use none, or one or more of ${ORGANIZER_EMAIL_KINDS.join(', ')}, separated by commas.`,
      );
    });

    it('refuses an empty entry between commas', () => {
      expect(() => parse('draft,')).toThrow(/- ORGANIZER_EMAILS: .*empty entry/);
      expect(() => parse(',draft')).toThrow(/- ORGANIZER_EMAILS: .*empty entry/);
      expect(() => parse(',')).toThrow(/- ORGANIZER_EMAILS: .*empty entry/);
    });

    it('refuses none with another email beside it', () => {
      expect(() => parse('none,draft')).toThrow(/- ORGANIZER_EMAILS: none can't be listed/);
    });

    it('reads none named twice as none', () => {
      expect(parse('none,none')).toEqual([]);
      expect(parse(' none , none ')).toEqual([]);
    });
  });

  it('accepts GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET together', () => {
    const env = parseEnv({ ...base, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' });
    expect(env.GOOGLE_CLIENT_ID).toBe('id');
    expect(env.GOOGLE_CLIENT_SECRET).toBe('secret');
  });
});

describe('magicComposeEnabled', () => {
  const originalEnv = { ...process.env };

  function setBaseEnv(): void {
    process.env.DATABASE_URL = 'postgres://x';
    process.env.AUTH_SECRET = 'x'.repeat(32);
    process.env.AUTH_URL = 'http://localhost:3000';
    process.env.EMAIL_FROM = 'test@example.com';
    process.env.EMAIL_TRANSPORT = 'console';
  }

  afterEach(() => {
    process.env = { ...originalEnv };
    resetEnvCache();
  });

  it('returns true when LLM_BASE_URL and LLM_MODEL are both set', () => {
    setBaseEnv();
    process.env.LLM_BASE_URL = 'https://api.openai.com/v1';
    process.env.LLM_MODEL = 'gpt-4o-mini';
    resetEnvCache();
    expect(magicComposeEnabled()).toBe(true);
  });

  it('returns false when both LLM_BASE_URL and LLM_MODEL are unset', () => {
    setBaseEnv();
    delete process.env.LLM_BASE_URL;
    delete process.env.LLM_MODEL;
    resetEnvCache();
    expect(magicComposeEnabled()).toBe(false);
  });
});

describe('organizerEmailOn', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    resetEnvCache();
  });

  function withOrganizerEmails(value: string | undefined): void {
    process.env = { ...originalEnv, ...base };
    if (value === undefined) delete process.env.ORGANIZER_EMAILS;
    else process.env.ORGANIZER_EMAILS = value;
    resetEnvCache();
  }

  it.each(ORGANIZER_EMAIL_KINDS)('is on for %j when ORGANIZER_EMAILS is unset', (kind) => {
    withOrganizerEmails(undefined);
    expect(organizerEmailOn(kind)).toBe(true);
  });

  it.each(ORGANIZER_EMAIL_KINDS)('is off for %j when ORGANIZER_EMAILS is none', (kind) => {
    withOrganizerEmails('none');
    expect(organizerEmailOn(kind)).toBe(false);
  });

  it.each(ORGANIZER_EMAIL_KINDS)('is on for %j only while the list names it', (kind) => {
    withOrganizerEmails(kind);
    for (const other of ORGANIZER_EMAIL_KINDS) {
      expect(organizerEmailOn(other)).toBe(other === kind);
    }
  });

  it('is on for the ended email while unset or named, and off while left out', () => {
    withOrganizerEmails(undefined);
    expect(organizerEmailOn('ended')).toBe(true);
    withOrganizerEmails('ended');
    expect(organizerEmailOn('ended')).toBe(true);
    withOrganizerEmails('draft,ended');
    expect(organizerEmailOn('ended')).toBe(true);
    withOrganizerEmails('draft');
    expect(organizerEmailOn('ended')).toBe(false);
    withOrganizerEmails('none');
    expect(organizerEmailOn('ended')).toBe(false);
  });

  it('is on for the unseen email while unset or named, and off while left out', () => {
    withOrganizerEmails(undefined);
    expect(organizerEmailOn('unseen')).toBe(true);
    withOrganizerEmails('unseen');
    expect(organizerEmailOn('unseen')).toBe(true);
    withOrganizerEmails('draft,unseen');
    expect(organizerEmailOn('unseen')).toBe(true);
    withOrganizerEmails('draft,ended');
    expect(organizerEmailOn('unseen')).toBe(false);
    withOrganizerEmails('none');
    expect(organizerEmailOn('unseen')).toBe(false);
  });
});
