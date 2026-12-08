// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import { CATALOG_LOCALES, languageName } from '@/i18n/config';
import { OTHER_LOCALE, TEST_LOCALES } from '@/i18n/testing/locales';
import { ship, shipOnlyEnglish } from '@/i18n/testing/ship';
import { DESCRIPTION_MAX_LENGTH, TITLE_MAX_LENGTH } from '@/lib/signup-limits';

// Unit tests have no server environment. The instance sets no language
// unless a test sets one. English comes from the catalog; any other language
// answers with the key it was asked for and the language.
const instance = vi.hoisted(() => ({ defaultLocale: undefined as string | undefined }));
vi.mock('@/i18n/server', async () => ({
  instanceDefaultLocale: () => instance.defaultLocale,
  getServerTranslator: (await import('@/i18n/testing/translator')).getTestServerTranslator,
}));

// The signup as the page loads it, and what the page needs around it: a
// session, the view it records and the server actions, which need a database.
const stored = vi.hoisted(() => ({
  description: '',
  settings: {} as Record<string, unknown>,
  fields: [] as { ref: string; label: string; fieldType: string; sortOrder: number }[],
  slots: [] as { values: Record<string, unknown> }[],
  /** The language stored on the organizer's account. */
  organizerLocale: null as string | null,
}));
vi.mock('@/auth/session', () => ({
  requireOrganizerSession: async () => ({ locale: stored.organizerLocale }),
  toActor: () => ({ kind: 'anonymous' }),
}));
vi.mock('@/services/signups.cached', () => ({
  loadSignupForOrganizer: async () => ({
    ok: true,
    value: {
      id: 'sig_1',
      workspaceId: 'ws_1',
      title: 'Snack duty — Spring season',
      description: stored.description,
      settings: stored.settings,
      fields: stored.fields,
      slots: stored.slots,
    },
  }),
}));
const views = vi.hoisted(() => ({ track: vi.fn(async (_view: unknown) => {}) }));
vi.mock('@/lib/view-tracker', () => ({ trackOrganizerView: views.track }));
vi.mock('../actions', () => ({
  saveSignupSettingsAction: vi.fn(),
  deleteSignupAction: vi.fn(),
  copySignupAction: vi.fn(),
}));
// A submit button shows its loading label only while its form is pending,
// which a test can't hold. This one shows it as an attribute instead.
vi.mock('@/components/ui/async-submit-button', async () => {
  const { createElement } = await import('react');
  type Props = { loadingLabel: string; children: ReactNode };
  return {
    AsyncSubmitButton: ({ loadingLabel, children }: Props) =>
      createElement('button', { type: 'submit', 'data-loading-label': loadingLabel }, children),
  };
});

const { default: SettingsTab } = await import('./page');

async function renderTab(searchParams: Record<string, string> = {}) {
  const page = await SettingsTab({
    params: Promise.resolve({ id: 'sig_1' }),
    searchParams: Promise.resolve(searchParams),
  });
  return render(page);
}

const languageSection = () => screen.queryByRole('region', { name: 'Language' });

afterEach(() => {
  cleanup();
  views.track.mockClear();
  stored.description = '';
  stored.settings = {};
  stored.fields = [];
  stored.slots = [];
  stored.organizerLocale = null;
  instance.defaultLocale = undefined;
});

describe('Settings tab: a refused save or delete', () => {
  it('reads as before, worded by the code the action sends', async () => {
    const lines = {
      forbidden: "You don't have edit access.",
      not_found: 'No longer available.',
      invalid_input: "Some values weren't accepted.",
      internal: 'Save failed.',
    };
    for (const [error, line] of Object.entries(lines)) {
      await renderTab({ error });
      expect(screen.getByRole('alert')).toHaveTextContent(line);
      cleanup();
    }
  });

  it('shows nothing for anything else, so a link can’t put words on the page', async () => {
    for (const error of ['Your account is locked. Email us at once.', 'toString', '']) {
      await renderTab({ error });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      cleanup();
    }
  });

  it.each(TEST_LOCALES)('is in the organizer’s language, %s', async (other) => {
    ship('organizer', ['en', other]);
    stored.organizerLocale = other;
    await renderTab({ error: 'forbidden' });
    expect(screen.getByRole('alert')).toHaveTextContent(
      `organizer.errors.code.forbidden in ${other}`,
    );
  });
});

describe('Settings tab: Signup language', () => {
  beforeEach(shipOnlyEnglish);

  it('isn’t there while one language has shipped to participants', async () => {
    await renderTab();
    expect(screen.getByRole('region', { name: 'Sign-up form' })).toBeInTheDocument();
    expect(languageSection()).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Signup language' })).not.toBeInTheDocument();
  });

  it('offers each shipped language by its own name once there are two', async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    stored.settings = { locale: OTHER_LOCALE };
    await renderTab();

    const section = languageSection();
    expect(section).toBeInTheDocument();
    const form = within(section!);
    expect(form.getByRole('group', { name: 'Signup language' })).toBeInTheDocument();
    const english = form.getByRole('radio', { name: 'English' });
    const other = form.getByRole('radio', { name: languageName(OTHER_LOCALE) });
    expect(english).toHaveAttribute('name', 'locale');
    expect(english).toHaveAttribute('value', 'en');
    expect(other).toHaveAttribute('value', OTHER_LOCALE);
    // Each name is marked as its own language, for screen readers.
    expect(form.getByText(languageName(OTHER_LOCALE))).toHaveAttribute('lang', OTHER_LOCALE);
    expect(other).toBeChecked();
    expect(english).not.toBeChecked();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows the instance’s language for a signup with none, or one that has left the list', async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    await renderTab();
    expect(screen.getByRole('radio', { name: 'English' })).toBeChecked();
    cleanup();

    stored.settings = { locale: 'xx' };
    await renderTab();
    expect(screen.getByRole('radio', { name: 'English' })).toBeChecked();
    expect(screen.getByRole('radio', { name: languageName(OTHER_LOCALE) })).not.toBeChecked();
    cleanup();

    // The instance's own, once it has shipped: what the signup's pages use.
    instance.defaultLocale = OTHER_LOCALE;
    await renderTab();
    expect(screen.getByRole('radio', { name: languageName(OTHER_LOCALE) })).toBeChecked();
  });

  it('says Saved after a save, and nothing for any other value', async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    await renderTab({ saved: '1' });
    expect(screen.getByRole('status')).toHaveTextContent(/^Saved$/);
    cleanup();

    for (const saved of ['language', 'true', '']) {
      await renderTab({ saved });
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      cleanup();
    }
  });
});

// #899's tophat: with a Save on each card, saving one dropped an unsaved
// change in the other without a word.
describe('Settings tab: one Save', () => {
  /** The form a control is in. */
  const formOf = (control: HTMLElement) => (control as HTMLInputElement).form!;
  const shown = (form: HTMLFormElement, name: string) =>
    (form.elements.namedItem(name) as HTMLInputElement | null)?.value;

  it('saves the email choice and the language together', async () => {
    ship('participant', ['en', OTHER_LOCALE]);
    stored.settings = { requireEmail: false, locale: OTHER_LOCALE };
    await renderTab();
    const form = formOf(screen.getByRole('radio', { name: 'Optional' }));
    expect(formOf(screen.getByRole('radio', { name: languageName(OTHER_LOCALE) }))).toBe(form);
    expect(screen.getAllByRole('button', { name: 'Save' })).toEqual([
      within(form).getByRole('button', { name: 'Save' }),
    ]);
    // Each choice says what it showed, so Save sends only what changed.
    expect(shown(form, 'requireEmailShown')).toBe('optional');
    expect(shown(form, 'localeShown')).toBe(OTHER_LOCALE);
    // Delete is a form of its own, outside it.
    expect(form).not.toContainElement(screen.getByRole('button', { name: 'Delete signup' }));
  });

  it('has the email choice alone while one language has shipped, with the same one Save', async () => {
    shipOnlyEnglish();
    await renderTab();
    const form = formOf(screen.getByRole('radio', { name: 'Required' }));
    expect(screen.getAllByRole('button', { name: 'Save' })).toEqual([
      within(form).getByRole('button', { name: 'Save' }),
    ]);
    expect(shown(form, 'requireEmailShown')).toBe('required');
    // No language to send, so the action sends none.
    expect(form.elements.namedItem('localeShown')).toBeNull();
    expect(form.elements.namedItem('locale')).toBeNull();
  });
});

// #592: reminders are switched on the date field, on the Build tab. This tab
// says whether they're on, by the field's own label, and where to change them.
describe('Settings tab: Reminders', () => {
  const remindersCard = () => within(screen.getByRole('region', { name: 'Reminders' }));
  const shift = { ref: 'when', label: 'Shift day', fieldType: 'date', sortOrder: 1 };
  const what = { ref: 'what', label: 'What', fieldType: 'text', sortOrder: 0 };
  const required = 'We email everyone their link to change or cancel.';
  const requiredWithReminder =
    'We email everyone their link to change or cancel, and a reminder the day before their slot.';

  it('says they’re on, by the date field’s label, and where to turn them off', async () => {
    stored.fields = [what, shift];
    stored.settings = { reminderFromFieldRef: 'when' };
    await renderTab();
    expect(
      remindersCard().getByText(
        "People who give an email get a reminder the day before their slot's Shift day. To turn reminders off, open Fields on the Build tab and choose Shift day.",
      ),
    ).toBeInTheDocument();
    // The email line says a reminder comes too.
    expect(screen.getByText(requiredWithReminder)).toBeInTheDocument();
    expect(screen.queryByText(required)).not.toBeInTheDocument();
  });

  it('says they’re off, and where to turn them on', async () => {
    stored.fields = [what, shift];
    stored.settings = { reminderFromFieldRef: 'when', sendReminders: false };
    await renderTab();
    expect(
      remindersCard().getByText(
        'Reminders are off. To turn them on, open Fields on the Build tab and choose Shift day.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(required)).toBeInTheDocument();
    expect(screen.queryByText(requiredWithReminder)).not.toBeInTheDocument();
  });

  it('says there are none when the slots have no date field', async () => {
    stored.fields = [what];
    await renderTab();
    expect(
      remindersCard().getByText('No reminders: your slots have no date field.'),
    ).toBeInTheDocument();
    expect(screen.getByText(required)).toBeInTheDocument();
  });

  it('keeps the Optional line’s word on reminders', async () => {
    stored.fields = [what, shift];
    stored.settings = { reminderFromFieldRef: 'when', requireEmail: false };
    await renderTab();
    expect(screen.getByRole('radio', { name: 'Optional' })).toBeChecked();
    expect(
      screen.getByText(/They get no emails, not even reminders/, { selector: 'p' }),
    ).toBeInTheDocument();
    expect(
      remindersCard().getByText(/^People who give an email get a reminder/),
    ).toBeInTheDocument();
  });

  it('has no switch of its own', async () => {
    stored.fields = [what, shift];
    stored.settings = { reminderFromFieldRef: 'when' };
    await renderTab();
    expect(remindersCard().queryByRole('checkbox')).not.toBeInTheDocument();
    expect(remindersCard().queryByRole('radio')).not.toBeInTheDocument();
    expect(remindersCard().queryByRole('button')).not.toBeInTheDocument();
  });

  it.each(TEST_LOCALES)('is in the organizer’s language, %s', async (other) => {
    ship('organizer', ['en', other]);
    stored.organizerLocale = other;
    stored.fields = [what, shift];
    stored.settings = { reminderFromFieldRef: 'when' };
    await renderTab();
    const card = within(
      screen.getByRole('region', { name: `organizer.signupSettings.reminders.title in ${other}` }),
    );
    expect(card.getByText(`organizer.signupSettings.reminders.on in ${other}`)).toBeInTheDocument();
    expect(
      screen.getByText(`organizer.signupSettings.signupForm.requiredHelpReminders in ${other}`),
    ).toBeInTheDocument();
  });
});

describe('Settings tab: its words', () => {
  /**
   * Each part of the tab, found by the words it should show, as a test reads
   * them: `say` gives the text for a key under `organizer.signupSettings`,
   * and `saved` the Saved notice's. Every catalog language is shipped to
   * participants, so Signup language is there.
   */
  async function expectTab(say: (key: string) => string, saved: string) {
    ship('participant', CATALOG_LOCALES);
    await renderTab({ saved: '1' });

    const form = within(screen.getByRole('region', { name: say('signupForm.title') }));
    expect(form.getByRole('group', { name: say('signupForm.askForEmail') })).toBeInTheDocument();
    expect(form.getByRole('radio', { name: say('signupForm.required') })).toBeChecked();
    expect(form.getByRole('radio', { name: say('signupForm.optional') })).not.toBeChecked();
    expect(form.getByText(say('signupForm.requiredHelp'))).toBeInTheDocument();
    expect(form.getByText(say('signupForm.optionalHelp'))).toBeInTheDocument();

    const language = within(screen.getByRole('region', { name: say('language.title') }));
    expect(language.getByRole('group', { name: say('language.legend') })).toBeInTheDocument();
    expect(language.getByText(say('language.help'))).toBeInTheDocument();

    const save = screen.getByRole('button', { name: say('save') });
    expect(save).toHaveAttribute('data-loading-label', say('saving'));
    expect(screen.getByRole('status')).toHaveTextContent(saved);

    const danger = within(screen.getByRole('region', { name: say('delete.title') }));
    expect(danger.getByText(say('delete.body'))).toBeInTheDocument();
    fireEvent.click(danger.getByRole('button', { name: say('delete.start') }));
    const confirm = within(danger.getByRole('alertdialog', { name: say('delete.label') }));
    expect(confirm.getByText(say('delete.question'))).toBeInTheDocument();
    expect(confirm.getByRole('button', { name: say('delete.confirm') })).toHaveAttribute(
      'data-loading-label',
      say('delete.deleting'),
    );
    fireEvent.click(confirm.getByRole('button', { name: say('delete.cancel') }));
    expect(danger.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(danger.getByRole('button', { name: say('delete.start') })).toBeInTheDocument();
  }

  /** The Run it again card, with a dated slot so New first date shows. */
  async function expectCopyCard(say: (key: string) => string) {
    stored.fields = [{ ref: 'date', label: 'Date', fieldType: 'date', sortOrder: 0 }];
    stored.slots = [{ values: { date: '2999-09-14' } }];
    await renderTab();
    const card = within(screen.getByRole('region', { name: say('copy.title') }));
    expect(card.getByText(say('copy.body'))).toBeInTheDocument();
    expect(card.getByRole('textbox', { name: say('copy.titleLabel') })).toBeInTheDocument();
    expect(card.getByRole('textbox', { name: say('copy.descriptionLabel') })).toBeInTheDocument();
    const firstDate = card.getByLabelText(say('copy.firstDate'));
    expect(firstDate).toHaveAccessibleDescription(say('copy.firstDateHelp'));
    expect(card.getByRole('button', { name: say('copy.submit') })).toHaveAttribute(
      'data-loading-label',
      say('copy.submitting'),
    );
  }

  it('reads as before in English, with no language stored', async () => {
    const english: Record<string, string> = {
      'signupForm.title': 'Sign-up form',
      'signupForm.askForEmail': 'Ask for an email address',
      'signupForm.required': 'Required',
      'signupForm.optional': 'Optional',
      'signupForm.requiredHelp': 'We email everyone their link to change or cancel.',
      'signupForm.optionalHelp':
        'People can leave it blank. They get no emails, not even reminders, so they need to save their link. If they lose it, they can sign up again and you can remove the old one on the Responses tab.',
      'language.title': 'Language',
      'language.legend': 'Signup language',
      'language.help':
        "This signup's page and emails use it for buttons, messages and dates. Write your title and slots in the same language. People who already signed up see it in the new language too.",
      save: 'Save',
      saving: 'Saving…',
      'delete.title': 'Delete this signup',
      'delete.body':
        'Deleting removes this signup from your dashboard and immediately makes its public link inaccessible.',
      'delete.start': 'Delete signup',
      'delete.label': 'Confirm signup deletion',
      'delete.question': 'This will delete the signup.',
      'delete.confirm': 'Yes, delete signup',
      'delete.deleting': 'Deleting…',
      'delete.cancel': 'Cancel',
      'copy.title': 'Run it again',
      'copy.body':
        'Make a draft with the same description, slots and settings, but nobody signed up. This signup stays as it is.',
      'copy.titleLabel': 'New title',
      'copy.descriptionLabel': 'Description',
      'copy.firstDate': 'New first date',
      'copy.firstDateHelp':
        'Your first date is Sat, Sep 14, 2999. Every date moves with the day you pick, so pick a Saturday to keep the same days of the week. Leave it blank to keep the dates.',
      'copy.submit': 'Make a copy',
      'copy.submitting': 'Copying…',
    };
    const say = (key: string) => english[key] ?? `no English for ${key}`;
    await expectTab(say, 'Saved');
    cleanup();
    await expectCopyCard(say);
  });

  it.each(TEST_LOCALES)('is in the organizer’s language, %s', async (other) => {
    ship('organizer', ['en', other]);
    stored.organizerLocale = other;
    const say = (key: string) => `organizer.signupSettings.${key} in ${other}`;
    await expectTab(say, `organizer.saveNotice.saved in ${other}`);
    // Each language is still named in itself, whatever the tab's language.
    expect(screen.getByRole('radio', { name: 'English' })).toBeInTheDocument();
    expect(screen.getByText(languageName(other))).toHaveAttribute('lang', other);
    cleanup();
    await expectCopyCard(say);
  });
});

describe('Settings tab: Run it again', () => {
  const card = () => within(screen.getByRole('region', { name: 'Run it again' }));
  const date = { ref: 'date', label: 'Date', fieldType: 'date', sortOrder: 1 };
  const what = { ref: 'what', label: 'What', fieldType: 'text', sortOrder: 0 };
  /** A Saturday rota of three weeks, from Sat, Sep 12, 2026. */
  const rota = [
    { values: { what: 'Oranges', date: '2026-09-19' } },
    { values: { what: 'Water', date: '2026-09-12' } },
    { values: { what: 'Oranges', date: '2026-09-26' } },
  ];

  // Whether the dates have passed is judged against today.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is a form of its own, with the title to start from and the button', async () => {
    stored.fields = [what, date];
    await renderTab();
    const title = card().getByRole('textbox', { name: 'New title' });
    expect(title).toHaveValue('Snack duty — Spring season');
    expect(title).toHaveAttribute('name', 'title');
    expect(title).toBeRequired();
    const form = (title as HTMLInputElement).form!;
    expect(within(form).getByRole('button', { name: 'Make a copy' })).toBeInTheDocument();
    // Apart from the tab's Save, so a copy doesn't save the settings or the other way round.
    expect(form).not.toContainElement(screen.getByRole('button', { name: 'Save' }));
  });

  // A description often names last time's dates, which the copy moves.
  it('shows the description to change, between the title and the first date', async () => {
    stored.description = 'Bring it to the field by 8:45.\nFirst game Saturday 12 September.';
    stored.fields = [what, date];
    stored.slots = rota;
    await renderTab();
    const description = card().getByRole('textbox', { name: 'Description' });
    expect(description.tagName).toBe('TEXTAREA');
    expect(description).toHaveValue(
      'Bring it to the field by 8:45.\nFirst game Saturday 12 September.',
    );
    expect(description).toHaveAttribute('name', 'description');
    expect(description).toHaveAttribute('maxLength', String(DESCRIPTION_MAX_LENGTH));
    expect(description).not.toBeRequired();
    const title = card().getByRole('textbox', { name: 'New title' });
    expect((description as HTMLTextAreaElement).form).toBe((title as HTMLInputElement).form);
    const order = [title, description, card().getByLabelText('New first date')];
    for (const [before, after] of [order.slice(0, 2), order.slice(1)] as const) {
      expect(before!.compareDocumentPosition(after!) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    }
  });

  it('shows an empty Description box for a signup with none', async () => {
    await renderTab();
    expect(card().getByRole('textbox', { name: 'Description' })).toHaveValue('');
  });

  it('asks for a new first date, left blank, saying where the dates start now', async () => {
    vi.setSystemTime(new Date('2026-09-01T12:00:00Z'));
    stored.fields = [what, date];
    stored.slots = rota;
    await renderTab();
    const firstDate = card().getByLabelText('New first date');
    expect(firstDate).toHaveAttribute('type', 'date');
    expect(firstDate).toHaveAttribute('name', 'firstDate');
    expect(firstDate).toHaveValue('');
    expect(firstDate).not.toBeRequired();
    expect(firstDate).toHaveAccessibleDescription(
      'Your first date is Sat, Sep 12, 2026. Every date moves with the day you pick, so pick a Saturday to keep the same days of the week. Leave it blank to keep the dates.',
    );
    expect(card().getByText(/^Your first date is/)).toHaveClass('text-ink-muted');
  });

  it('says first, in the warning colour, when every date has passed', async () => {
    vi.setSystemTime(new Date('2026-09-27T12:00:00Z'));
    stored.fields = [what, date];
    stored.slots = rota;
    await renderTab();
    expect(card().getByLabelText('New first date')).toHaveAccessibleDescription(
      'All your dates have passed. Your first date was Sat, Sep 12, 2026. Every date moves with the day you pick, so pick a Saturday to keep the same days of the week.',
    );
    expect(card().getByText(/^All your dates have passed/)).toHaveClass('text-warn');
  });

  it('doesn’t call the dates passed while the last is still to come', async () => {
    vi.setSystemTime(new Date('2026-09-26T12:00:00Z'));
    stored.fields = [what, date];
    stored.slots = rota;
    await renderTab();
    expect(card().getByText(/^Your first date is Sat, Sep 12, 2026/)).toBeInTheDocument();
  });

  it('has no first date when no slot has a date to move', async () => {
    stored.fields = [what];
    stored.slots = [{ values: { what: 'Bread' } }];
    await renderTab();
    expect(card().queryByLabelText('New first date')).not.toBeInTheDocument();
    expect(card().getByRole('button', { name: 'Make a copy' })).toBeInTheDocument();
    cleanup();

    // A date field whose every slot is blank has nothing to move either.
    stored.fields = [what, date];
    stored.slots = [{ values: { what: 'Bread', date: '' } }, { values: { what: 'Cheese' } }];
    await renderTab();
    expect(card().queryByLabelText('New first date')).not.toBeInTheDocument();
  });

  it('shows what was typed again after a refused copy', async () => {
    vi.setSystemTime(new Date('2026-12-04T12:00:00Z'));
    stored.fields = [what, date];
    stored.slots = rota;
    stored.description = 'Bring it to the field by 8:45.';
    await renderTab({
      copyError: 'invalid_input',
      copyReason: 'title_too_short',
      copyTitle: ' a',
      copyDescription: 'Bring it by 9.\nFirst game 6 March.',
      copyFirstDate: '2027-03-06',
    });
    expect(card().getByRole('textbox', { name: 'New title' })).toHaveValue(' a');
    expect(card().getByRole('textbox', { name: 'Description' })).toHaveValue(
      'Bring it by 9.\nFirst game 6 March.',
    );
    expect(card().getByLabelText('New first date')).toHaveValue('2027-03-06');
    cleanup();

    // Emptied, the box comes back empty, not with the signup's own.
    await renderTab({ copyError: 'forbidden', copyDescription: '' });
    expect(card().getByRole('textbox', { name: 'Description' })).toHaveValue('');
  });

  // Slot dates show no year, so a year typed wrong reads right everywhere
  // else: the refusal goes where the mistake is.
  it('says under New first date that a day has passed, keeping what was typed', async () => {
    vi.setSystemTime(new Date('2026-12-04T12:00:00Z'));
    stored.fields = [what, date];
    stored.slots = rota;
    await renderTab({
      copyError: 'invalid_input',
      copyReason: 'first_date_passed',
      copyTitle: 'Snack duty — Fall season',
      copyDescription: 'First game Saturday 4 January.',
      copyFirstDate: '2025-01-04',
    });
    const firstDate = card().getByLabelText('New first date');
    expect(firstDate).toHaveValue('2025-01-04');
    expect(firstDate).toHaveAttribute('aria-invalid', 'true');
    expect(firstDate).toHaveAccessibleDescription(
      /^That day has passed\. Choose today or a later day\. All your dates have passed\./,
    );
    const alert = card().getByRole('alert');
    expect(alert).toHaveTextContent('That day has passed. Choose today or a later day.');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    // Under the box, not above the form.
    expect(firstDate.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(firstDate.parentElement).toContainElement(alert);
    expect(alert.parentElement).toHaveFocus();
    expect(card().getByRole('textbox', { name: 'New title' })).toHaveValue(
      'Snack duty — Fall season',
    );
    expect(card().getByRole('textbox', { name: 'Description' })).toHaveValue(
      'First game Saturday 4 January.',
    );
  });

  it('marks New first date only for a day that has passed', async () => {
    stored.fields = [what, date];
    stored.slots = rota;
    await renderTab({ copyError: 'forbidden', copyFirstDate: '2025-01-04' });
    const firstDate = card().getByLabelText('New first date');
    expect(firstDate).not.toHaveAttribute('aria-invalid');
    expect(firstDate.parentElement).not.toContainElement(card().getByRole('alert'));
  });

  // Only a link could say so: with no box, the form sends no first date.
  it('says a day has passed at the top of the card when there’s no first date box', async () => {
    stored.fields = [what];
    stored.slots = [{ values: { what: 'Bread' } }];
    await renderTab({ copyError: 'invalid_input', copyReason: 'first_date_passed' });
    expect(card().getByRole('alert')).toHaveTextContent(
      'That day has passed. Choose today or a later day.',
    );
    expect(card().getByRole('alert').parentElement).toHaveFocus();
  });

  it('puts nothing in the boxes from a link without a refusal, or that they couldn’t hold', async () => {
    stored.fields = [what, date];
    stored.slots = rota;
    await renderTab({ copyTitle: 'Somebody else’s words', copyFirstDate: '2027-03-06' });
    expect(card().getByRole('textbox', { name: 'New title' })).toHaveValue(
      'Snack duty — Spring season',
    );
    expect(card().getByLabelText('New first date')).toHaveValue('');
    cleanup();

    await renderTab({
      copyError: 'forbidden',
      copyTitle: 'x'.repeat(TITLE_MAX_LENGTH + 1),
      copyFirstDate: 'next Saturday',
    });
    expect(card().getByRole('textbox', { name: 'New title' })).toHaveValue(
      'Snack duty — Spring season',
    );
    expect(card().getByLabelText('New first date')).toHaveValue('');
  });

  it('words a refused copy in the card, from the code the action sends', async () => {
    await renderTab({ copyError: 'forbidden' });
    expect(card().getByRole('alert')).toHaveTextContent("You don't have edit access.");
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    // Back from pressing Make a copy, the address has lost its #use-again,
    // so the line takes the focus to be seen and read.
    expect(card().getByRole('alert').parentElement).toHaveFocus();
    cleanup();

    await renderTab({ copyError: 'rate_limited', copyWait: '12' });
    expect(card().getByRole('alert')).toHaveTextContent(
      "You've created a lot of signups in the last hour. Try again in about 12 minutes.",
    );
    cleanup();

    await renderTab({ copyError: 'invalid_input', copyReason: 'title_too_short' });
    expect(card().getByRole('alert')).toHaveTextContent('Title must be at least 2 characters.');
    cleanup();

    await renderTab({ copyError: 'Your account is locked. Email us at once.' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('leaves a refused save or delete where it is, at the top of the tab', async () => {
    await renderTab({ error: 'forbidden' });
    expect(document.body).toHaveFocus();
    expect(screen.getByRole('alert').parentElement).not.toHaveAttribute('tabindex');
  });

  it.each(TEST_LOCALES)('words a refused copy in the organizer’s language, %s', async (other) => {
    ship('organizer', ['en', other]);
    stored.organizerLocale = other;
    await renderTab({ copyError: 'forbidden' });
    const region = screen.getByRole('region', {
      name: `organizer.signupSettings.copy.title in ${other}`,
    });
    expect(within(region).getByRole('alert')).toHaveTextContent(
      `organizer.errors.code.forbidden in ${other}`,
    );
  });
});

// Run it again, on a finished signup's header, its phone menu and its row on
// Your signups, comes here with where it was chosen (`?via=`).
describe('Settings tab: reached by Run it again', () => {
  const card = () => within(screen.getByRole('region', { name: 'Run it again' }));
  const title = () => card().getByRole('textbox', { name: 'New title' });
  const viaSent = () => (title() as HTMLInputElement).form!.querySelector('input[name="via"]');

  it.each(['header', 'menu', 'list'])(
    'sends %s with the copy, and puts the caret in New title',
    async (via) => {
      await renderTab({ via });
      expect(viaSent()).toHaveAttribute('type', 'hidden');
      expect(viaSent()).toHaveValue(via);
      expect(title()).toHaveFocus();
      expect(views.track).toHaveBeenCalledWith(
        expect.objectContaining({ payload: { section: 'settings', via } }),
      );
    },
  );

  it('sends nothing, and moves no focus, when the tab was opened any other way', async () => {
    await renderTab();
    expect(viaSent()).toBeNull();
    expect(title()).not.toHaveFocus();
    expect(views.track).toHaveBeenCalledWith(
      expect.objectContaining({ payload: { section: 'settings' } }),
    );
  });

  // The address is anyone's to write, and the value goes into the activity log.
  it.each(['email', 'Header', ''])('drops %j', async (via) => {
    await renderTab({ via });
    expect(viaSent()).toBeNull();
    expect(title()).not.toHaveFocus();
    expect(views.track).toHaveBeenCalledWith(
      expect.objectContaining({ payload: { section: 'settings' } }),
    );
  });

  // Back from a refused copy, the alert is what to read first, and the visit
  // was counted the first time.
  it('keeps it after a refused copy, with the focus on the refusal, not New title', async () => {
    await renderTab({ copyError: 'forbidden', via: 'list' });
    expect(card().getByRole('alert').parentElement).toHaveFocus();
    expect(viaSent()).toHaveValue('list');
    expect(title()).not.toHaveFocus();
    expect(views.track).toHaveBeenCalledWith(
      expect.objectContaining({ payload: { section: 'settings' } }),
    );
  });
});
