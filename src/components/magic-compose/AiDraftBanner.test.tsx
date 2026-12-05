// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { CatalogLocale } from '@/i18n/config';
import { OTHER_LOCALE, TEST_LOCALES } from '@/i18n/testing/locales';
import { getTestTranslator } from '@/i18n/testing/translator';
import { getTranslator, messagesFor } from '@/i18n/translator';
import { warningSentence, type DraftWarning } from '@/lib/magic-compose/draft-warnings';
import { keepAiDraft, readAiDraftDescription } from './ai-draft-keep';
import { AI_DRAFT_DESCRIPTION_KEY_PREFIX, AI_DRAFT_WARNINGS_KEY_PREFIX } from './ai-draft-storage';
import { AiDraftBanner } from './AiDraftBanner';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/app/signups/sig_test',
  useSearchParams: () => new URLSearchParams('aiDraft=1'),
}));

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
});

/** The banner's own words in English, as the signup's layout words them. */
const aiDraft = getTestTranslator('organizer.aiDraft');

/** The warnings' messages in `locale`, English under any its catalog lacks. */
const warningsIn = (locale: CatalogLocale) =>
  getTranslator(locale, 'organizer.aiDraft.warnings', {
    onError: (error) => {
      throw error;
    },
  });

/** The link the signup's layout passes while Magic Compose is on. */
const REDRAFT = { href: '/app/signups/new?redraft=sig_test', label: aiDraft('redraft') };

function renderBanner(
  fieldsCount: number,
  slotsCount: number,
  {
    locale = 'en',
    status = 'draft',
    redraft = REDRAFT,
  }: {
    locale?: CatalogLocale;
    status?: string;
    /** Null for none. */
    redraft?: { href: string; label: string } | null;
  } = {},
) {
  render(
    <AiDraftBanner
      signupId="sig_test"
      signupStatus={status}
      text={{
        title: aiDraft('title', { fields: fieldsCount, slots: slotsCount }),
        body: aiDraft('body'),
        dismiss: aiDraft('dismiss'),
      }}
      redraft={redraft ?? undefined}
      locale={locale}
      warningMessages={messagesFor(locale, 'organizer.aiDraft.warnings')}
    />,
  );
}

const WARNINGS: DraftWarning[] = [
  { code: 'values_blanked', count: 2 },
  { code: 'enum_fields_to_text', fields: ['Shift', 'Role'] },
  { code: 'text_cut', field: 'description', max: 2000 },
];
const OLD_SENTENCE = 'Removed 1 duplicate field the AI tried to add twice.';

/** The warnings box's items, once its code has loaded, found by its heading. */
async function warningItems(heading = 'A few things to double-check') {
  const box = (await screen.findByText(heading)).parentElement!;
  expect(box).toHaveAttribute('role', 'status');
  return within(box)
    .getAllByRole('listitem')
    .map((item) => item.textContent);
}

/** Gives a lazy warnings box the time to appear, before saying it didn't. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('<AiDraftBanner />', () => {
  it('counts one field and one slot in the singular', () => {
    renderBanner(1, 1);
    expect(screen.getByText("Here's your draft, 1 field and 1 slot")).toBeInTheDocument();
    expect(screen.getByText("Edit anything below, then publish when you're ready.")).toBeVisible();
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
  });

  it('counts several fields and slots as fields, never columns', () => {
    renderBanner(2, 3);
    expect(screen.getByText("Here's your draft, 2 fields and 3 slots")).toBeInTheDocument();
    expect(screen.queryByText(/column/i)).not.toBeInTheDocument();
  });

  it('words the warnings kept for the draft, in English as the API does', async () => {
    keepAiDraft('sig_test', WARNINGS, '');
    renderBanner(2, 3);
    expect(await warningItems()).toEqual(WARNINGS.map(warningSentence));
  });

  it('shows no warnings box when none were kept', async () => {
    renderBanner(2, 3);
    await settle();
    expect(screen.queryByText('A few things to double-check')).not.toBeInTheDocument();
  });

  it('leaves out English sentences kept by a tab from before warnings had codes', async () => {
    window.sessionStorage.setItem(
      `${AI_DRAFT_WARNINGS_KEY_PREFIX}sig_test`,
      JSON.stringify([OLD_SENTENCE]),
    );
    renderBanner(2, 3);
    await settle();
    expect(screen.getByText("Here's your draft, 2 fields and 3 slots")).toBeInTheDocument();
    expect(screen.queryByText('A few things to double-check')).not.toBeInTheDocument();
    expect(screen.queryByText(OLD_SENTENCE)).not.toBeInTheDocument();
  });

  it('shows the first 10 warnings it knows', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ code: 'stray_values', count: i + 1 }));
    window.sessionStorage.setItem(
      `${AI_DRAFT_WARNINGS_KEY_PREFIX}sig_test`,
      JSON.stringify([OLD_SENTENCE, { code: 'something_new' }, ...many]),
    );
    renderBanner(2, 3);
    expect(await warningItems()).toEqual(
      many.slice(0, 10).map((w) => warningSentence(w as DraftWarning)),
    );
  });

  it('shows only the coded warnings from a list that mixes in an old sentence', async () => {
    window.sessionStorage.setItem(
      `${AI_DRAFT_WARNINGS_KEY_PREFIX}sig_test`,
      JSON.stringify([OLD_SENTENCE, WARNINGS[0]]),
    );
    renderBanner(2, 3);
    expect(await warningItems()).toEqual([warningSentence(WARNINGS[0]!)]);
  });

  it('shows nothing on a signup that is no longer a draft, and forgets its warnings and description', () => {
    keepAiDraft('sig_test', WARNINGS, 'Bake sale');
    renderBanner(2, 3, { status: 'open' });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem(`${AI_DRAFT_WARNINGS_KEY_PREFIX}sig_test`)).toBeNull();
    expect(window.sessionStorage.getItem(`${AI_DRAFT_DESCRIPTION_KEY_PREFIX}sig_test`)).toBeNull();
  });

  it('links to New signup to change the description, after the body', () => {
    renderBanner(2, 3);
    const link = screen.getByRole('link', { name: 'Not what you wanted? Change your description' });
    expect(link).toHaveAttribute('href', '/app/signups/new?redraft=sig_test');
    expect(link.closest('p')).toHaveTextContent(
      "Edit anything below, then publish when you're ready. Not what you wanted? Change your description",
    );
  });

  it('shows no link when the layout passes none, as while Magic Compose is off', () => {
    renderBanner(2, 3, { redraft: null });
    expect(screen.getByText("Here's your draft, 2 fields and 3 slots")).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('keeps the description while it shows, and forgets it with the warnings on Dismiss', () => {
    keepAiDraft('sig_test', WARNINGS, 'Bake sale');
    renderBanner(2, 3);
    expect(readAiDraftDescription('sig_test')).toBe('Bake sale');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(window.sessionStorage.getItem(`${AI_DRAFT_WARNINGS_KEY_PREFIX}sig_test`)).toBeNull();
    expect(window.sessionStorage.getItem(`${AI_DRAFT_DESCRIPTION_KEY_PREFIX}sig_test`)).toBeNull();
  });

  it('words the kept-draft warning a redraft can bring', async () => {
    keepAiDraft('sig_test', [{ code: 'earlier_draft_kept' }], '');
    renderBanner(2, 3);
    expect(await warningItems()).toEqual([
      "Your earlier draft had been changed, so we kept it. It's still on Your signups.",
    ]);
  });

  it('takes every word of the warnings from the messages the layout passes', async () => {
    const english = messagesFor('en', 'organizer.aiDraft.warnings') as {
      organizer: { aiDraft: { warnings: Record<string, unknown> } };
    };
    const standIns = Object.fromEntries(
      Object.keys(english.organizer.aiDraft.warnings).map((key) => [
        key,
        `${key} in ${OTHER_LOCALE}`,
      ]),
    );
    keepAiDraft('sig_test', [...WARNINGS, { code: 'text_cut', field: 'title', max: 120 }], '');
    render(
      <AiDraftBanner
        signupId="sig_test"
        signupStatus="draft"
        text={{ title: 'title', body: 'body', dismiss: 'dismiss' }}
        locale={OTHER_LOCALE}
        warningMessages={{ organizer: { aiDraft: { warnings: standIns } } }}
      />,
    );
    expect(await warningItems(`heading in ${OTHER_LOCALE}`)).toEqual([
      `valuesBlanked in ${OTHER_LOCALE}`,
      `enumFieldsToText in ${OTHER_LOCALE}`,
      `descriptionCut in ${OTHER_LOCALE}`,
      `titleCut in ${OTHER_LOCALE}`,
    ]);
  });

  it.each(TEST_LOCALES)(
    "words the warnings in the organizer's language, its numbers too (%s)",
    async (locale) => {
      const t = warningsIn(locale);
      keepAiDraft('sig_test', WARNINGS, '');
      renderBanner(2, 3, { locale });
      const fields = new Intl.ListFormat(locale, { type: 'unit', style: 'short' });
      const items = await warningItems(t('heading'));
      expect(items).toEqual([
        t('valuesBlanked', { count: 2 }),
        t('enumFieldsToText', { count: 2, fields: fields.format(['Shift', 'Role']) }),
        t('descriptionCut', { max: 2000 }),
      ]);
      // The limit is written as the language writes numbers.
      expect(items[2]).toContain(new Intl.NumberFormat(locale).format(2000));
    },
  );
});
