// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DraftPreview } from '@/app/api/signups/magic-compose/preview';
import { ClientMessages } from '@/i18n/ClientMessages';
import { CATALOG_LOCALES } from '@/i18n/config';
import { standInMessages } from '@/i18n/testing/client-messages';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { messagesFor } from '@/i18n/translator';
import { MAGIC_COMPOSE_NAMESPACES } from './client-namespaces';
import { Compose } from './Compose';
import { Drafting } from './Drafting';
import { MagicComposeRoot } from './MagicComposeRoot';
import { Questions } from './Questions';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/**
 * Magic Compose's start, drafting and error screens take every word from the
 * messages the New signup page gives `ClientMessages`, in the organizer's
 * language: here stand-ins that name their key, in a language that isn't
 * English. What's left is the organizer's own: their description, and the
 * draft the AI made from it.
 */
const standIns = standInMessages(OTHER_LOCALE, MAGIC_COMPOSE_NAMESPACES);
const inStandIns = (ui: ReactElement) => render(ui, { wrapper: standIns });
const isMessage = (text: string) =>
  new RegExp(`^organizer\\.(compose|errors)\\.[\\w.]+ in ${OTHER_LOCALE}$`).test(text);

/** Every word on the page people read or hear: text, and the attributes that carry words. */
function wordsOnPage(): string[] {
  const words: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim();
    if (text) words.push(text);
  }
  for (const element of document.body.querySelectorAll('*')) {
    for (const name of ['aria-label', 'placeholder', 'title']) {
      const value = element.getAttribute(name)?.trim();
      if (value) words.push(value);
    }
  }
  return words;
}

/** The words on the page that are neither a message nor `content`, nor only digits and signs. */
function strays(content: readonly string[]): string[] {
  return wordsOnPage().filter(
    (text) => !isMessage(text) && !content.includes(text) && /\p{L}/u.test(text),
  );
}

const DRAFT: DraftPreview = {
  title: 'Bake sale',
  description: 'Bring something sweet.',
  fields: ['What', 'When', 'Where', 'Who', 'Why'].map((label) => ({
    ref: label.toLowerCase(),
    label,
    fieldType: 'text' as const,
  })),
  slots: Array.from({ length: 12 }, (_, i) => ({
    values: { what: `Cake ${i + 1}`, when: 'Saturday', where: 'Hall', who: '', why: 'Fun' },
    capacity: i === 0 ? null : 2,
  })),
};
const DRAFT_CONTENT = [
  DRAFT.title,
  DRAFT.description,
  ...DRAFT.fields.map((f) => f.label),
  ...DRAFT.slots.flatMap((s) => Object.values(s.values).map(String)),
];

describe('Magic Compose’s own words', () => {
  it('start: every word is a message, and the examples are in the organizer’s language', () => {
    let prompt = '';
    const setPrompt = vi.fn((value: string) => {
      prompt = value;
    });
    const { rerender } = inStandIns(<Compose prompt="" setPrompt={setPrompt} onDraft={() => {}} />);
    expect(strays([])).toEqual([]);
    expect(screen.getByRole('textbox')).toHaveAccessibleName(
      `organizer.compose.describe in ${OTHER_LOCALE}`,
    );

    // An example puts its description, in that language, in the box.
    fireEvent.click(
      screen.getByText(`organizer.compose.starters.classroom.label in ${OTHER_LOCALE}`),
    );
    expect(prompt).toBe(`organizer.compose.starters.classroom.body in ${OTHER_LOCALE}`);
    rerender(<Compose prompt={prompt} setPrompt={setPrompt} onDraft={() => {}} />);
    expect(screen.getByText(`organizer.compose.loaded in ${OTHER_LOCALE}`)).toBeInTheDocument();
    // The organizer didn't write it, so filling in by hand starts blank.
    expect(
      screen.getByRole('link', { name: `organizer.compose.skip in ${OTHER_LOCALE}` }),
    ).toHaveAttribute('href', '/app/signups/new?manual=1');

    const long = 'a'.repeat(4500);
    rerender(<Compose prompt={long} setPrompt={setPrompt} onDraft={() => {}} />);
    expect(screen.getByText(`organizer.compose.countOver in ${OTHER_LOCALE}`)).toBeInTheDocument();
    expect(strays([long])).toEqual([]);
  });

  it('reading: every word is a message', () => {
    inStandIns(
      <Drafting
        prompt="Bake sale"
        locale={OTHER_LOCALE}
        draft={null}
        onCancel={() => {}}
        onAnimationDone={() => {}}
      />,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      `organizer.compose.drafting.readingTitle in ${OTHER_LOCALE}`,
    );
    expect(strays([])).toEqual([]);
  });

  it('drafting: every word is a message or the draft', () => {
    vi.useFakeTimers();
    const done = vi.fn();
    inStandIns(
      <Drafting
        prompt="Bake sale"
        locale={OTHER_LOCALE}
        draft={DRAFT}
        onCancel={() => {}}
        onAnimationDone={done}
      />,
    );
    for (let ms = 0; !done.mock.calls.length && ms < 20_000; ms += 100) {
      act(() => {
        vi.advanceTimersByTime(100);
      });
    }
    expect(done).toHaveBeenCalled();
    expect(screen.getAllByText(`organizer.compose.drafting.more in ${OTHER_LOCALE}`)).toHaveLength(
      2,
    );
    expect(screen.getAllByText(`organizer.compose.drafting.shown in ${OTHER_LOCALE}`)).toHaveLength(
      2,
    );
    expect(strays(DRAFT_CONTENT)).toEqual([]);
  });

  it('drafting from answers: every word is a message or an answer', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    inStandIns(
      <Drafting
        prompt="Bake sale"
        locale={OTHER_LOCALE}
        followUp={{ what: { picked: ['Staff the table'], added: ['Bake'] }, howMany: [2, null] }}
        draft={null}
        onCancel={() => {}}
        onAnimationDone={() => {}}
      />,
    );
    await screen.findByRole('region', {
      name: `organizer.compose.draftingFrom.label in ${OTHER_LOCALE}`,
    });
    // The steps on one line, for a phone.
    await screen.findByText(`organizer.compose.steps.readShort in ${OTHER_LOCALE}`);
    expect(
      screen.getByText(`organizer.compose.draftingFrom.noLimit in ${OTHER_LOCALE}`),
    ).toBeInTheDocument();
    expect(strays(['Staff the table', 'Bake'])).toEqual([]);
  });

  it('errors: the hour’s drafts used up, worded from the messages', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: {
                code: 'rate_limited',
                message: 'too many requests',
                details: { retryAfterSeconds: 700, bucket: 'magic.compose' },
              },
            }),
            { status: 429 },
          ),
      ),
    );
    inStandIns(<MagicComposeRoot />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Bake sale' } });
    fireEvent.click(
      screen.getByRole('button', { name: `organizer.compose.draft in ${OTHER_LOCALE}` }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      `organizer.compose.errors.hourlyLimit in ${OTHER_LOCALE}`,
    );
    expect(strays(['Bake sale'])).toEqual([]);
  });

  it('questions: every word is a message, an option the AI offered, a time, or the organizer’s', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: {
                questions: {
                  topics: ['what', 'when', 'how_many'],
                  whatOptions: ['Bake', 'Staff the table'],
                },
              },
            }),
            { status: 200 },
          ),
      ),
    );
    const message = (key: string) => `organizer.compose.${key} in ${OTHER_LOCALE}`;
    inStandIns(<MagicComposeRoot />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Bake sale' } });
    fireEvent.click(screen.getByRole('button', { name: message('draft') }));
    await screen.findByRole('heading', { name: message('questions.heading') });

    fireEvent.click(screen.getByRole('button', { name: 'Staff the table' }));
    const add = screen.getByRole('textbox', { name: message('questions.what.addLabel') });
    fireEvent.change(add, { target: { value: 'Bring drinks' } });
    fireEvent.keyDown(add, { key: 'Enter' });
    // The time boxes' times, and how long each end would make it, are times, not words.
    const times = () =>
      [...document.querySelectorAll('option')]
        .flatMap((option) => [...option.childNodes].map((node) => node.textContent?.trim() ?? ''))
        .filter((text) => !isMessage(text));
    const answers = ['Bake sale', 'Bake', 'Staff the table', 'Bring drinks'];
    expect(strays([...answers, ...times()])).toEqual([]);

    // A start time with no date can't go: the screen says why, in its words.
    fireEvent.change(screen.getByLabelText(message('questions.when.starts')), {
      target: { value: '09:00' },
    });
    fireEvent.click(screen.getByRole('button', { name: message('draft') }));
    expect(await screen.findByText(message('questions.problems.noDate'))).toBeInTheDocument();
    expect(strays([...answers, ...times()])).toEqual([]);

    fireEvent.click(screen.getByLabelText(message('questions.when.several')));
    expect(screen.getByLabelText(message('questions.when.whichDays'))).toHaveAttribute(
      'placeholder',
      message('questions.when.whichDaysPlaceholder'),
    );
    fireEvent.click(screen.getByLabelText(message('questions.when.notDecided')));
    expect(screen.getByText(message('questions.when.notDecidedHint'))).toBeInTheDocument();
    expect(strays(answers)).toEqual([]);

    // Back writes the answers into the description in the organizer's words.
    fireEvent.click(screen.getByRole('button', { name: message('questions.back') }));
    expect(screen.getByRole('textbox')).toHaveValue(
      ['Bake sale', message('answers.what')].join('\n'),
    );
  });

  it.each(CATALOG_LOCALES)(
    'finds every message it reads in what its page passes (%s)',
    (locale) => {
      const error = vi.spyOn(console, 'error');
      render(
        <ClientMessages locale={locale} messages={messagesFor(locale, MAGIC_COMPOSE_NAMESPACES)}>
          <Compose prompt={'a'.repeat(4500)} setPrompt={() => {}} onDraft={() => {}} />
          <Drafting
            prompt="Bake sale"
            locale={locale}
            draft={null}
            onCancel={() => {}}
            onAnimationDone={() => {}}
          />
          <Questions
            prompt="Bake sale"
            locale={locale}
            questions={{ topics: ['what', 'when', 'how_many'], whatOptions: ['Bake', 'Staff'] }}
            answers={{
              picked: ['Bake'],
              added: [],
              pending: '',
              when: 'one_day',
              date: '2026-11-14',
              from: '09:00',
              to: '',
              several: '',
              counts: {},
            }}
            setAnswers={() => {}}
            error={null}
            onBack={() => {}}
            onSend={() => {}}
            onInvalid={() => {}}
          />
        </ClientMessages>,
      );
      expect(error).not.toHaveBeenCalled();
      expect(document.body.textContent).not.toMatch(/organizer\.compose\./);
    },
  );
});
