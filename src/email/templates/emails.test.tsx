import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createElement, type ReactElement } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CATALOG_LOCALES, type CatalogLocale } from '@/i18n/config';
import { englishName, TEST_LOCALES } from '@/i18n/testing/locales';
import { getPrecompiledTranslator } from '@/i18n/testing/precompiled';
import type { Namespace } from '@/i18n/translator';
import { REMINDER_LEAD_HOURS } from '@/lib/reminder-lead';
import en from '@/messages/en.json';
import { emailSamples } from '../../../scripts/lib/email-samples';
import { renderEmail } from '../render';
import { CommitmentConfirmationEmail } from './commitment-confirmation';

/**
 * Which translators the templates get: the worker's (the raw JSON, through
 * use-intl's full formatter, throwing on anything it would report), or, while
 * `web` is set, the web process's (the catalogs as Next precompiles them,
 * through the formatter it swaps in), built ahead in `beforeAll`.
 */
const translators = vi.hoisted(() => ({
  web: false,
  precompiled: new Map<string, unknown>(),
  precompiledUsed: 0,
}));

vi.mock('@/i18n/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/i18n/server')>();
  const { getTranslator } = await import('@/i18n/translator');
  const getServerTranslator = (locale: CatalogLocale, namespace: Namespace): unknown => {
    if (!translators.web) {
      return getTranslator(locale, namespace, {
        onError: (error) => {
          throw error;
        },
      });
    }
    const t = translators.precompiled.get(`${locale} ${namespace}`);
    if (!t) throw new Error(`no precompiled translator for ${namespace} in ${locale}`);
    translators.precompiledUsed += 1;
    return t;
  };
  return { ...actual, getServerTranslator };
});

/**
 * Writes an email as the worker renders it, its HTML and its plain text, to
 * `translation-review/<lang>/emails/`, for a translation's review in context
 * (docs/translating.md). The text starts with a `Subject:` line, because the
 * subject isn't in the body. Only with TRANSLATION_SCREENSHOTS=1, which
 * `pnpm translation:screenshots` sets; the folder is gitignored.
 */
function writeForReview(
  { lang, name, subject }: { lang: string; name: string; subject: string },
  { html, text }: { html: string; text: string },
) {
  const dir = path.resolve(import.meta.dirname, '../../../translation-review', lang, 'emails');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${name}.html`), html);
  writeFileSync(path.join(dir, `${name}.txt`), `Subject: ${subject}\n\n${text}`);
}

/** `element` rendered with the web process's translators, or the worker's. */
async function render(element: ReactElement, { web }: { web: boolean }) {
  translators.web = web;
  try {
    return await renderEmail(element);
  } finally {
    translators.web = false;
  }
}

/**
 * The confirmation is rendered in the web process, which formats the catalogs
 * Next precompiled; the reminder and the time-changed email in the worker,
 * which formats the raw JSON; the sign-in email in the web process too.
 * src/i18n/precompiled.test.ts holds the two formatters to the same text
 * message by message; this holds them to the same email, rich text and all,
 * for every sample `pnpm email:dev` shows, in English and in every test
 * language.
 */
describe('each email, from the catalogs as the web process gets them', () => {
  beforeAll(async () => {
    const namespaces = [
      ...Object.keys(en.email).map((section) => `email.${section}` as Namespace),
      'auth.email' as const,
    ];
    for (const locale of CATALOG_LOCALES) {
      for (const namespace of namespaces) {
        translators.precompiled.set(
          `${locale} ${namespace}`,
          await getPrecompiledTranslator(locale, namespace),
        );
      }
    }
  });

  // Every English sample but the sign-in email, which is the organizer's, is
  // a participant's. Each test language has a sample of each, and of the
  // sign-in email.
  const participantEmails = emailSamples
    .filter(({ lang, name }) => lang === 'en' && name !== 'magic-link')
    .map(({ name }) => name);

  it.each(TEST_LOCALES.map((locale) => [englishName(locale), locale] as const))(
    'includes every email in %s',
    (_language, locale) => {
      expect(participantEmails).toEqual([
        'commitment-confirmation',
        'reminder',
        'reminder-changed',
        'slot-changed',
      ]);
      expect(emailSamples.filter(({ lang }) => lang === locale).map(({ name }) => name)).toEqual([
        ...participantEmails.map((name) => `${name}-${locale}`),
        `magic-link-${locale}`,
      ]);
    },
  );

  it.each(emailSamples.map((sample) => [sample.name, sample] as const))(
    'renders %s as the worker does',
    async (_name, sample) => {
      const { element } = sample;
      const worker = await render(element, { web: false });
      const used = translators.precompiledUsed;
      const web = await render(element, { web: true });
      expect(web).toEqual(worker);
      expect(translators.precompiledUsed).toBeGreaterThan(used);
      if (process.env.TRANSLATION_SCREENSHOTS === '1') writeForReview(sample, worker);
    },
  );
});

/**
 * The preview text an email's HTML carries, the line inboxes show after the
 * subject: the text at the start of React Email's hidden preview block,
 * unescaped.
 */
function previewText(html: string): string | undefined {
  const preview = /<div style="display:none[^"]*">([^<]*)</.exec(html)?.[1];
  return preview
    ?.replaceAll('&#x27;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

describe('each participant email', () => {
  it.each(
    emailSamples
      .filter(({ name }) => !name.startsWith('magic-link'))
      .map((sample) => [sample.name, sample] as const),
  )('previews %s with its subject', async (_name, { element, subject }) => {
    const { html } = await render(element, { web: false });
    expect(previewText(html)).toBe(subject);
  });
});

/**
 * SpamAssassin's `__FONT_INVIS` (rulesrc/sandbox/jhardin/20_misc_testing.cf),
 * as it reads the decoded HTML: a tag whose style sets a font size it takes
 * for invisible, followed by text. It counts any size under 1 in rem, so
 * Tailwind's `text-xs` (0.75rem) and `text-sm` (0.875rem) set it off. With an
 * ordinary Message-ID it scores 2.5 as FONT_INVIS_MSGID.
 */
const SPAMASSASSIN_FONT_INVIS =
  /<(?!style)[a-z]+\s[^>]{1,80}(?:font(?:-size)?\s*:\s*(?:0*[01](?:\.\d+)?(?:px|pt|Q|vw|vh|vmin)|0+(?:\.\d+)?(?:cm|mm|pc|ch|rem|lh|vmax|%)|0+(?:\.0\d*)(?:em|ex|in))(?:\s[a-z]|\s*[;'])|['"\s;]color\s*:\s*transparent\s*[;'])[^>]{0,80}>[a-z0-9]/i;

describe('every email', () => {
  it.each(emailSamples.map((sample) => [sample.name, sample] as const))(
    'has no text SpamAssassin reads as invisible in %s',
    async (_name, { element }) => {
      const { html } = await render(element, { web: false });
      expect(html).not.toMatch(SPAMASSASSIN_FONT_INVIS);
    },
  );
});

describe('the confirmation', () => {
  // The catalog words a 24-hour lead as "the day before".
  it('promises the reminder the day before', async () => {
    expect(REMINDER_LEAD_HOURS).toBe(24);
    const { text } = await render(
      createElement(CommitmentConfirmationEmail, {
        locale: 'en',
        participantName: 'Pat',
        signupTitle: 'Bake sale',
        manageUrl: 'https://example.com/s/bake-sale/c/fake',
        slotDetails: [],
        slotSummary: '',
        promisesReminder: true,
      }),
      { web: false },
    );
    expect(text.replace(/\s+/g, ' ')).toContain("We'll also send you a reminder the day before.");
  });
});
